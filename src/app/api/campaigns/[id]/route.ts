import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { z } from "zod";
import {
  jsonNoStore,
  notFoundError,
  publicErrorMessage,
  serverError,
} from "@/lib/http";
import { deleteCampaign, getCampaign } from "@/server/repos/campaigns";
import { eq } from "drizzle-orm";
import { leads, companyFitResults, titleFitResults } from "@/server/db/schema";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const idSchema = z.uuid();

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

export async function GET_exportCsv(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const campaign = await getCampaign(getDb(), id);
    if (!campaign) return notFoundError("Campaign not found");

    const db = getDb();

    // Build CSV rows with fit verdicts.
    const leadRows = await db
      .select({
        emailRaw: leads.emailRaw,
        firstNameRaw: leads.firstNameRaw,
        lastNameRaw: leads.lastNameRaw,
        titleRaw: leads.titleRaw,
        companyNameRaw: leads.companyNameRaw,
        status: leads.status,
        companyFit: companyFitResults.verdict,
        titleFit: titleFitResults.verdict,
      })
      .from(leads)
      .leftJoin(companyFitResults, eq(companyFitResults.campaignId, leads.campaignId))
      .leftJoin(titleFitResults, eq(titleFitResults.campaignId, leads.campaignId))
      .where(eq(leads.campaignId, id));

    // Construct CSV content.
    const headers = "Email,First Name,Last Name,Title,Company Name,Status,Company Fit,Title Fit";
    interface CsvRow {
      emailRaw: string;
      firstNameRaw: string;
      lastNameRaw: string;
      titleRaw: string;
      companyNameRaw: string;
      status: string;
      companyFit: string | null;
      titleFit: string | null;
    }
    const rows = leadRows.map(
      (l): string =>
        `${(l as unknown as CsvRow).emailRaw || ""},${(l as unknown as CsvRow).firstNameRaw || ""},${(l as unknown as CsvRow).lastNameRaw || ""},${(l as unknown as CsvRow).titleRaw || ""},${(l as unknown as CsvRow).companyNameRaw || ""},${(l as unknown as CsvRow).status || ""},${(l as unknown as CsvRow).companyFit || ""},${(l as unknown as CsvRow).titleFit || ""}`,
    );
    const csvContent = [headers, ...rows].join("\r\n");

    return new NextResponse(csvContent, {
      headers: {
        "Content-Disposition": `attachment; filename="campaign-${id}-leads.csv"`,
        "Content-Type": "text/csv",
      },
    });
  } catch (error) {
    return serverError("Failed to export CSV", error);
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
