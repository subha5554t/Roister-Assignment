import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonNoStore, notFoundError, serverError } from "@/lib/http";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { runTick } from "@/server/pipeline/engine";
import { clearStaleLease, hasLiveLease } from "@/server/pipeline/lease";

export const dynamic = "force-dynamic";

/**
 * The tick runs one pipeline stage under a lease. The stage respects
 * `TICK_BUDGET_MS`, so the function stays well below this limit.
 */
export const maxDuration = 60;

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

/**
 * GET returns the current campaign state for the UI poll. It never mutates
 * anything, so a dashboard refresh cannot disturb a running job.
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

    return jsonNoStore({
      id: campaign.id,
      status: campaign.status,
      stage: campaign.stage,
      stats: campaign.stats,
      totalRows: campaign.totalRows,
      imported: campaign.stats.imported ?? campaign.totalRows,
      heartbeatAt: campaign.heartbeatAt,
      leaseOwner: campaign.leaseOwner,
      lastError: campaign.lastError,
    });
  } catch (error) {
    return serverError("Failed to load campaign state", error);
  }
}

/**
 * POST runs one pipeline stage.
 *
 * The client polls this every couple of seconds while a campaign is running;
 * each call advances the campaign by exactly one stage. A stale lease (from a
 * killed worker) is cleared first so the tick can take over.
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
      return jsonNoStore({
        ran: false,
        done: true,
        status: campaign.status,
        stage: campaign.stage,
        stats: campaign.stats,
      });
    }

    if (campaign.status === "paused") {
      return jsonNoStore({
        ran: false,
        done: false,
        status: campaign.status,
        stage: campaign.stage,
        stats: campaign.stats,
        reason: "paused",
      });
    }

    // A lease that outlived its TTL belongs to a dead worker: take it over.
    if (!(await hasLiveLease(db, id))) {
      await clearStaleLease(db, id);
    }

    const outcome = await runTick(db, id);

    return jsonNoStore({
      ran: outcome.ran,
      done: outcome.done,
      status: outcome.status,
      stage: outcome.stage,
      stats: outcome.stats,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
    });
  } catch (error) {
    return serverError("Tick failed", error);
  }
}
