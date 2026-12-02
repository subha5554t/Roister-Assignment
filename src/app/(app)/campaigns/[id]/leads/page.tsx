import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { z } from "zod";
import { FitBadge } from "@/components/fit-badge";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import ProcessingStepper from "@/components/processing-stepper";
import { sql, eq } from "drizzle-orm";

import { campaigns } from "@/server/db/schema";
import { leads, companyFitResults, titleFitResults } from "@/server/db/schema";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const idSchema = z.uuid();

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "Invalid campaign ID" }, { status: 400 });

  try {
    const db = getDb();

    // Acquire lease: only one tick may run at a time per campaign.
    const [campaign] = await db
      .update(campaigns)
      .set({ leaseOwner: "worker" })
      .where(eq(campaigns.id, id))
      .returning();

    if (!campaign) {
      return NextResponse.json({ success: false, details: "Another tick is running or campaign not found." });
    }

    // Return current state for the tick.
    return NextResponse.json({ success: true, id: campaign.id, status: campaign.status, stage: campaign.stage });
  } catch (error) {
    return NextResponse.json({ error: "Tick failed", details: (error as Error).message }, { status: 500 });
  }
}

export async function POST(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  return GET(_request, { params });
}

export default async function LeadsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) throw "Invalid campaign ID";

  const { tab } = await searchParams;
  const requested = Array.isArray(tab) ? tab[0] : tab;
  const active = requested && ["overview", "leads"].includes(requested) ? requested : "leads";

  const db = getDb();
  const campaign = await getCampaign(db, id);
  if (!campaign) return null;

  const imported = campaign.stats?.imported ?? campaign.totalRows;
  const hasResults = imported > 0;

  // Fetch all leads for this campaign with their fit results.
  const leadRows = await db
    .select()
    .from(leads)
    .where(eq(leads.campaignId, id))
    .orderBy(leads.rowIndex);

  // Build maps of company_fit_results and title_fit_results verdicts.
  const companyFitMap = new Map<string, "fit" | "no_fit" | "error">();
  const titleFitMap = new Map<string, "fit" | "no_fit" | "error">();

  if (campaign.status === "completed" || campaign.status === "completed_with_errors") {
    // Load company fit results.
    const companyResults = await db
      .select({ companyKey: companyFitResults.companyKey, verdict: companyFitResults.verdict })
      .from(companyFitResults)
      .where(eq(companyFitResults.campaignId, id));

    for (const r of companyResults) {
      companyFitMap.set(r.companyKey, r.verdict as "fit" | "no_fit" | "error");
    }

    // Load title fit results.
    const titleResults = await db
      .select({ titleKey: titleFitResults.titleKey, verdict: titleFitResults.verdict })
      .from(titleFitResults)
      .where(eq(titleFitResults.campaignId, id));

    for (const r of titleResults) {
      titleFitMap.set(r.titleKey, r.verdict as "fit" | "no_fit" | "error");
    }
  }

  // If no leads, show empty state.
  if (!leadRows.length) {
    return (
      <div className="p-6 text-center">
        <h2 className="text-lg font-semibold">Leads</h2>
        <p className="mt-2 text-muted-foreground">No leads yet.</p>
      </div>
    );
  }

  // Build the rows with fit data.
  const leadElements = leadRows.map((lead) => {
    const companyKey = lead.companyKey ?? "unknown";
    const titleKey = lead.titleKey ?? "unknown";
    const companyFit = companyFitMap.get(companyKey) ?? "no_fit";
    const titleFit = titleFitMap.get(titleKey) ?? "no_fit";
    return (
      <tr key={lead.id} className="border-b transition-colors hover:bg-muted/50">
        <td className="p-3 align-middle">
          <a href={`mailto:${lead.emailRaw}`} className="underline text-primary hover:text-primary/90">
            {lead.emailRaw || "—"}
          </a>
        </td>
        <td className="p-3 align-middle">
          {lead.firstNameRaw || "—"} {lead.lastNameRaw || "—"}
        </td>
        <td className="p-3 align-middle">{lead.titleRaw || "—"}</td>
        <td className="p-3 align-middle">{lead.companyNameRaw || "—"}</td>
        <td className="p-3 align-middle">
          <FitBadge verdict={companyFit} />{" "}
          <FitBadge verdict={titleFit} />
        </td>
      </tr>
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <Link href="/campaigns" aria-label="Back to campaigns">
          <span>
            <ArrowLeft className="size-4" aria-hidden="true" />
          </span>
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{campaign.name}</h1>
        <StatusBadge status={campaign.status} />
      </div>

      <ProcessingStepper
        steps={["Import", "Clean", "Company Fit", "Title Fit", "Finalize"]}
        currentStep={campaign.stage}
      />

      <div className="overflow-x-auto">
        <table className="w-full rounded-lg border bg-card">
          <thead>
            <tr>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">#</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Email</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Name</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Company</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Fit</th>
            </tr>
          </thead>
          <tbody>{leadElements}</tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href="/campaigns" aria-label="Back to campaigns">
            <span>
              <ArrowLeft className="size-4" aria-hidden="true" />
            </span>
          </Link>
        </Button>
        <Button asChild variant="default" size="sm" onClick={() => window.location.href = `/campaigns/${id}/export-csv`}>
          Export CSV
        </Button>
        <Button asChild variant="link" size="sm" aria-label="Stop campaign">
          Stop
        </Button>
      </div>
    </div>
  );
}
