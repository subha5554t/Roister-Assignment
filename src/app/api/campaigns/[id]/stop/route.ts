import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonNoStore, notFoundError, serverError } from "@/lib/http";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { campaigns } from "@/server/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

/**
 * Stop a running campaign.
 *
 * The status flips to `stopping`; the next tick notices and parks the campaign
 * as `paused`. This is safer than killing work in flight: a half-finished
 * stage always leaves consistent state in the database.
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

    if (campaign.status === "completed" || campaign.status === "completed_with_errors") {
      return jsonNoStore(
        { error: `Campaign is already ${campaign.status}` },
        { status: 409 },
      );
    }

    await db
      .update(campaigns)
      .set({ status: "stopping", updatedAt: new Date() })
      .where(eq(campaigns.id, id));

    return jsonNoStore({ status: "stopping" });
  } catch (error) {
    return serverError("Failed to stop campaign", error);
  }
}
