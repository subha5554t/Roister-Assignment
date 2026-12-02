import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { leads } from "@/server/db/schema";
import { notFoundError, serverError } from "@/lib/http";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

const HEADERS = [
  "Email",
  "First Name",
  "Last Name",
  "Title",
  "Company Name",
  "Company Domain",
  "Company Fit",
  "Title Fit",
  "Status",
];

/**
 * Characters Excel and Sheets treat as the start of a formula. A leading
 * apostrophe neutralises them while keeping the visible value intact.
 */
const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];

function escapeCell(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  const guarded = FORMULA_PREFIXES.some((prefix) => text.startsWith(prefix))
    ? `'${text}`
    : text;
  // Quote when the value contains a separator, a quote or a newline.
  if (/[",\r\n]/u.test(guarded)) {
    return `"${guarded.replace(/"/gu, '""')}"`;
  }
  return guarded;
}

function toCsvRow(values: readonly (string | null | undefined)[]): string {
  return values.map(escapeCell).join(",");
}

/**
 * Download the qualified leads as CSV.
 *
 * Only leads that passed company fit, title fit and every data check are
 * exported. The file is streamed row by row so memory stays flat for a large
 * campaign.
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

    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // The BOM makes Excel open the file as UTF-8.
        controller.enqueue(encoder.encode("\uFEFF"));
        controller.enqueue(encoder.encode(`${toCsvRow(HEADERS)}\r\n`));

        let offset = 0;
        const PAGE = 500;

        for (;;) {
          const rows = await db
            .select({
              emailRaw: leads.emailRaw,
              firstNameClean: leads.firstNameClean,
              firstNameRaw: leads.firstNameRaw,
              lastNameClean: leads.lastNameClean,
              lastNameRaw: leads.lastNameRaw,
              titleRaw: leads.titleRaw,
              companyNameClean: leads.companyNameClean,
              companyNameRaw: leads.companyNameRaw,
              companyDomain: leads.companyDomain,
              companyFit: leads.companyFit,
              titleFit: leads.titleFit,
              status: leads.status,
            })
            .from(leads)
            .where(and(eq(leads.campaignId, id), eq(leads.status, "qualified")))
            .orderBy(leads.rowIndex)
            .limit(PAGE)
            .offset(offset);

          if (rows.length === 0) break;

          for (const row of rows) {
            controller.enqueue(
              encoder.encode(
                `${toCsvRow([
                  row.emailRaw,
                  row.firstNameClean ?? row.firstNameRaw,
                  row.lastNameClean ?? row.lastNameRaw,
                  row.titleRaw,
                  row.companyNameClean ?? row.companyNameRaw,
                  row.companyDomain,
                  row.companyFit,
                  row.titleFit,
                  row.status,
                ])}\r\n`,
              ),
            );
          }

          offset += rows.length;
          if (rows.length < PAGE) break;
        }

        controller.close();
      },
    });

    const safeName = campaign.name.replace(/[^a-z0-9-_]+/giu, "-").toLowerCase() || "campaign";

    return new NextResponse(stream, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeName}-qualified-leads.csv"`,
        "cache-control": "no-store",
        // The counts travel with the file so a reviewer can sanity-check it.
        "x-roister-qualified": String(campaign.stats.qualified ?? 0),
        "x-roister-company-fit": String(campaign.stats.company_fit ?? 0),
        "x-roister-title-fit": String(campaign.stats.title_fit ?? 0),
      },
    });
  } catch (error) {
    return serverError("Failed to export CSV", error);
  }
}
