import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonNoStore, notFoundError, serverError } from "@/lib/http";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { campaigns } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import type { CampaignStatus } from "@/lib/campaign-status";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

/**
 * Resume a paused campaign.
 *
 * The status returns to the stage it was paused on, so the next tick
 * continues from the last completed stage instead of starting over.
 */
export async function POST(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const db = getDb();
    const campaign = await getCampaign(db, id);
    if (!campaign) return notFoundError("Campaign not found");

    if (campaign.status !== "paused" && campaign.status !== "stopping") {
      return jsonNoStore(
        { error: `Campaign is not paused (status: ${campaign.status})` },
        { status: 409 },
      );
    }

    const status = campaign.stage === "done" ? ("completed" as CampaignStatus) : statusForStage(campaign.stage);

    await db
      .update(campaigns)
      .set({ status, updatedAt: new Date() })
      .where(eq(campaigns.id, id));

    return jsonNoStore({ status, stage: campaign.stage });
  } catch (error) {
    return serverError("Failed to resume campaign", error);
  }
}

/** Map a pipeline stage back to the campaign status that runs it. */
function statusForStage(stage: string): CampaignStatus {
  switch (stage) {
    case "import":
      return "importing";
    case "clean":
      return "cleaning";
    case "company_fit":
      return "company_fit";
    case "title_fit":
      return "title_fit";
    case "finalize":
      return "finalizing";
    default:
      return "cleaning";
  }
}
