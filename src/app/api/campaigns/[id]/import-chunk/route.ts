import { NextResponse } from "next/server";
import { z } from "zod";
import { mapHeaders } from "@/core/csv-columns";
import { getEnv } from "@/lib/env";
import { jsonNoStore, notFoundError, readJsonBody, serverError, validationError } from "@/lib/http";
import { getDb } from "@/server/db/client";
import { buildLeadRows } from "@/server/import";
import { getCampaign, replaceImportErrors, updateCampaignImport } from "@/server/repos/campaigns";
import { bulkInsertLeads } from "@/server/repos/leads";

export const dynamic = "force-dynamic";

/** A chunk is a few megabytes; the insert is bounded and fast. */
export const maxDuration = 60;

/** A 2.5 MB chunk of rows plus JSON overhead; Vercel caps requests at 4.5 MB. */
const MAX_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_ROWS_PER_CHUNK = 5_000;

const rowSchema = z.record(z.string(), z.union([z.string(), z.null()]));

const parseErrorSchema = z.object({
  rowIndex: z.number().int().min(0),
  message: z.string().min(1).max(500),
  excerpt: z.string().max(500).optional(),
});

const chunkSchema = z
  .object({
    chunkIndex: z.number().int().min(0).max(100_000),
    startRow: z.number().int().min(0),
    totalRows: z.number().int().min(1),
    headers: z.array(z.string().max(200)).min(1).max(200).optional(),
    rows: z.array(rowSchema).max(MAX_ROWS_PER_CHUNK),
    parseErrors: z.array(parseErrorSchema).max(MAX_ROWS_PER_CHUNK).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.startRow + value.rows.length > value.totalRows) {
      ctx.addIssue({
        code: "custom",
        path: ["rows"],
        message: "Chunk rows exceed totalRows",
      });
    }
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

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    return NextResponse.json(
      { error: "Content-Type must be application/json" },
      { status: 415 },
    );
  }

  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_CHUNK_BYTES) {
    return NextResponse.json({ error: "Import chunk is too large" }, { status: 413 });
  }

  const body = await readJsonBody(request);
  if (body === undefined) {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  const parsed = chunkSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const chunk = parsed.data;
  if (chunk.totalRows > env.MAX_CSV_ROWS) {
    return NextResponse.json(
      { error: `CSV exceeds the ${env.MAX_CSV_ROWS.toLocaleString("en-US")} row limit` },
      { status: 413 },
    );
  }

  try {
    const campaign = await getCampaign(getDb(), id);
    if (!campaign) return notFoundError("Campaign not found");
    if (campaign.status !== "importing") {
      return NextResponse.json(
        { error: `Campaign is not importing (status: ${campaign.status})` },
        { status: 409 },
      );
    }

    const headers =
      chunk.headers && chunk.headers.length > 0 ? chunk.headers : campaign.headerOrder;
    if (headers.length === 0) {
      return NextResponse.json(
        {
          error: "Invalid request",
          issues: [{ path: "headers", message: "Headers are required on the first chunk" }],
        },
        { status: 400 },
      );
    }

    const { mapping, missing } = mapHeaders(headers);
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: "Invalid CSV headers",
          issues: missing.map((field) => ({
            path: "headers",
            message: `Missing required column: ${field}`,
          })),
        },
        { status: 422 },
      );
    }

    const db = getDb();
    const leadRows = buildLeadRows({
      campaignId: id,
      startRow: chunk.startRow,
      rows: chunk.rows,
      mapping,
    });
    const inserted = await bulkInsertLeads(db, leadRows);

    // Papa reports at most one error per row; keep the last message per index.
    const errorsByRow = new Map<number, { rowIndex: number; message: string; excerpt?: string }>();
    for (const error of chunk.parseErrors ?? []) {
      if (error.rowIndex < chunk.startRow) continue;
      if (error.rowIndex >= chunk.startRow + chunk.rows.length) continue;
      errorsByRow.set(error.rowIndex, error);
    }

    await replaceImportErrors(
      db,
      id,
      chunk.startRow,
      chunk.rows.length,
      [...errorsByRow.values()],
    );

    await updateCampaignImport(db, id, {
      totalRows: chunk.totalRows,
      headerOrder: headers,
    });

    return jsonNoStore({
      inserted,
      received: chunk.rows.length,
      parseErrors: errorsByRow.size,
      totalRows: chunk.totalRows,
    });
  } catch (error) {
    return serverError("Failed to import CSV chunk", error);
  }
}
