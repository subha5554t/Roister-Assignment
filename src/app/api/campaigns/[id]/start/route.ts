import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import {
  jsonNoStore,
  notFoundError,
  serverError,
  validationError,
} from "@/lib/http";
import { getDb } from "@/server/db/client";
import {
  getCampaign,
  getImportStatus,
  markCampaignStarted,
} from "@/server/repos/campaigns";

export const dynamic = "force-dynamic";

const startSchema = z.object({
  filename: z.string().trim().min(1).max(255).optional(),
  sizeBytes: z
    .number()
    .int()
    .min(0)
    .max(100 * 1024 * 1024)
    .optional(),
  totalRows: z.number().int().min(1).optional(),
});

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

export async function POST(
  request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const env = getEnv();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  const declared = Number(request.headers.get("content-length") ?? "0");
  const rawText = await request.text();
  let raw: unknown = {};

  if (rawText.trim().length > 0) {
    const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("application/json")) {
      return NextResponse.json(
        { error: "Content-Type must be application/json" },
        { status: 415 },
      );
    }
    try {
      raw = JSON.parse(rawText);
    } catch {
      return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
    }
  } else if (Number.isFinite(declared) && declared > 0) {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  const parsed = startSchema.safeParse(raw);
  if (!parsed.success) return validationError(parsed.error);

  try {
    const db = getDb();
    const campaign = await getCampaign(db, id);
    if (!campaign) return notFoundError("Campaign not found");

    if (campaign.status !== "importing") {
      return NextResponse.json(
        { error: `Campaign is not importing (status: ${campaign.status})` },
        { status: 409 },
      );
    }

    const totalRows = parsed.data.totalRows ?? campaign.totalRows;
    if (totalRows <= 0) {
      return NextResponse.json({ error: "No CSV rows were imported" }, { status: 409 });
    }
    if (totalRows > env.MAX_CSV_ROWS) {
      return NextResponse.json(
        { error: `CSV exceeds the ${env.MAX_CSV_ROWS.toLocaleString("en-US")} row limit` },
        { status: 413 },
      );
    }
    if (parsed.data.totalRows && campaign.totalRows !== parsed.data.totalRows) {
      return NextResponse.json(
        {
          error: "Row count changed during import",
          expected: campaign.totalRows,
          received: parsed.data.totalRows,
        },
        { status: 409 },
      );
    }

    const status = await getImportStatus(db, id, totalRows);
    if (status.receivedRows < totalRows) {
      return NextResponse.json(
        {
          error: "Import incomplete",
          receivedRows: status.receivedRows,
          totalRows,
          missingRows: status.missingRows,
        },
        { status: 409 },
      );
    }

    await markCampaignStarted(db, id, {
      filename: parsed.data.filename ?? "leads.csv",
      sizeBytes: parsed.data.sizeBytes ?? 0,
      rowCount: totalRows,
    });

    return jsonNoStore({
      campaign: {
        id,
        status: "cleaning",
        stage: "clean",
        totalRows,
        receivedRows: status.receivedRows,
      },
    });
  } catch (error) {
    return serverError("Failed to start campaign", error);
  }
}
