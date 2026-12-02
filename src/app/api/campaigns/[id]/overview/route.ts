import { NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { companyFitResults, prompts, titleFitResults } from "@/server/db/schema";
import { jsonNoStore, notFoundError, serverError } from "@/lib/http";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

/**
 * Everything the overview tab needs: the funnel stats, the prompts that were
 * used, and the per-unit verdicts.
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

    const companyPrompts = await db
      .select({
        id: prompts.id,
        version: prompts.version,
        content: prompts.content,
        source: prompts.source,
      })
      .from(prompts)
      .where(and(eq(prompts.campaignId, id), eq(prompts.kind, "company")))
      .orderBy(desc(prompts.version))
      .limit(1);

    const titlePrompts = await db
      .select({
        id: prompts.id,
        version: prompts.version,
        content: prompts.content,
        source: prompts.source,
      })
      .from(prompts)
      .where(and(eq(prompts.campaignId, id), eq(prompts.kind, "title")))
      .orderBy(desc(prompts.version))
      .limit(1);

    // Only the results of the prompt versions that produced the current
    // list are shown: a re-run keeps the old versions in the table for the
    // audit trail, and showing them twice would be misleading.
    const companyResults = await db
      .select({
        key: companyFitResults.companyKey,
        verdict: companyFitResults.verdict,
        reason: companyFitResults.reason,
      })
      .from(companyFitResults)
      .where(
        and(
          eq(companyFitResults.campaignId, id),
          eq(companyFitResults.promptVersion, campaign.companyPromptVersion ?? -1),
        ),
      );

    const titleResults = await db
      .select({
        key: titleFitResults.titleKey,
        verdict: titleFitResults.verdict,
        reason: titleFitResults.reason,
      })
      .from(titleFitResults)
      .where(
        and(
          eq(titleFitResults.campaignId, id),
          eq(titleFitResults.promptVersion, campaign.titlePromptVersion ?? -1),
        ),
      );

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
      prompts: {
        company: companyPrompts[0] ?? null,
        title: titlePrompts[0] ?? null,
      },
      results: {
        company: companyResults,
        title: titleResults,
      },
    });
  } catch (error) {
    return serverError("Failed to load overview", error);
  }
}
