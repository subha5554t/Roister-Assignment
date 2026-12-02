import { NextResponse } from "next/server";
import { z } from "zod";
import {
  jsonNoStore,
  notFoundError,
  publicErrorMessage,
  serverError,
} from "@/lib/http";
import { getDb } from "@/server/db/client";
import { deleteCampaign, getCampaign } from "@/server/repos/campaigns";

export const dynamic = "force-dynamic";

const idSchema = z.uuid();

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const campaign = await getCampaign(getDb(), id);
    if (!campaign) return notFoundError("Campaign not found");

    return jsonNoStore({
      campaign: {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        stage: campaign.stage,
        totalRows: campaign.totalRows,
        stats: campaign.stats,
        lastError: publicErrorMessage(campaign.lastError),
        createdAt: campaign.createdAt,
        updatedAt: campaign.updatedAt,
        completedAt: campaign.completedAt,
      },
    });
  } catch (error) {
    return serverError("Failed to load campaign", error);
  }
}

export async function DELETE(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const deleted = await deleteCampaign(getDb(), id);
    if (!deleted) return notFoundError("Campaign not found");
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return serverError("Failed to delete campaign", error);
  }
}
