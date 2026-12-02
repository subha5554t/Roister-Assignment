import { NextResponse } from "next/server";
import { z } from "zod";
import {
  jsonNoStore,
  readJsonBody,
  rejectUnsupportedBody,
  serverError,
  validationError,
} from "@/lib/http";
import { getDb } from "@/server/db/client";
import {
  createCampaign,
  listCampaignSummaries,
} from "@/server/repos/campaigns";

export const dynamic = "force-dynamic";

const createCampaignSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Campaign name is required")
    .max(120, "Campaign name must be 120 characters or fewer"),
});

export async function GET(): Promise<NextResponse> {
  try {
    const campaigns = await listCampaignSummaries(getDb());
    return jsonNoStore({ campaigns });
  } catch (error) {
    return serverError("Failed to load campaigns", error);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const unsupported = rejectUnsupportedBody(request);
  if (unsupported) return unsupported;

  const body = await readJsonBody(request);
  if (body === undefined) {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  const parsed = createCampaignSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  try {
    const campaign = await createCampaign(getDb(), parsed.data.name);
    return jsonNoStore(
      {
        campaign: {
          id: campaign.id,
          name: campaign.name,
          status: campaign.status,
          stage: campaign.stage,
          leads: campaign.stats.imported ?? campaign.totalRows,
          createdAt: campaign.createdAt,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return serverError("Failed to create campaign", error);
  }
}
