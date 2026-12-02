import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { prompts } from "@/server/db/schema";
import { jsonNoStore, notFoundError, serverError } from "@/lib/http";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

/**
 * Everything the overview tab needs: the funnel stats and the prompts that
 * produced the current list.
 *
 * The endpoint is polled every two seconds while the campaign runs, so it
 * stays small: the per-unit verdicts live in the results tables and are
 * fetched per page by the leads tab.
 */
export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const db = getDb();
    const campaign = await getCampaign(db, id);
    if (!campaign) return notFoundError("Campaign not found");

    // The prompts that produced the current list, not the latest stored
    // versions: a prompt that was edited but not re-run is not in use yet.
    const usedPrompt = async (kind: "company" | "title", version: number | null) => {
      if (version === null) return null;
      const [row] = await db
        .select({
          kind: prompts.kind,
          version: prompts.version,
          content: prompts.content,
          source: prompts.source,
        })
        .from(prompts)
        .where(
          and(
            eq(prompts.campaignId, id),
            eq(prompts.kind, kind),
            eq(prompts.version, version),
          ),
        )
        .limit(1);
      return row ?? null;
    };

    const promptsUsed = {
      company: await usedPrompt("company", campaign.companyPromptVersion ?? null),
      title: await usedPrompt("title", campaign.titlePromptVersion ?? null),
    };

    return jsonNoStore({
      campaign: {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        stage: campaign.stage,
        totalRows: campaign.totalRows,
        stats: campaign.stats,
        lastError: campaign.lastError,
        updatedAt: campaign.updatedAt,
        completedAt: campaign.completedAt,
      },
      promptsUsed,
    });
  } catch (error) {
    return serverError("Failed to load overview", error);
  }
}
