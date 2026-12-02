import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { CampaignTabs } from "@/components/campaigns/campaign-tabs";
import { StatCard } from "@/components/stat-card";
import { StatusBadge } from "@/components/status-badge";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Campaign",
};

const TABS = new Set(["overview", "prompts", "files", "leads"]);

function EmptyPanel({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-lg border bg-card px-6 py-12 text-center">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

export default async function CampaignDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const { tab } = await searchParams;
  const requested = Array.isArray(tab) ? tab[0] : tab;
  const active = requested && TABS.has(requested) ? requested : "overview";

  const campaign = await getCampaign(getDb(), id);
  if (!campaign) notFound();

  const imported = campaign.stats.imported ?? campaign.totalRows;
  const hasResults = imported > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <Button asChild variant="ghost" size="icon-sm" className="-ml-1">
          <Link href="/campaigns" aria-label="Back to campaigns">
            <ArrowLeft className="size-4" aria-hidden="true" />
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">{campaign.name}</h1>
        <StatusBadge status={campaign.status} />
      </div>

      <CampaignTabs campaignId={campaign.id} active={active} />

      {active === "overview" ? (
        hasResults ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Total Imported" value={imported} />
            <StatCard label="After Cleaning" value={campaign.stats.after_cleaning ?? 0} />
            <StatCard label="Company Fit" value={campaign.stats.company_fit ?? 0} />
            <StatCard label="Title Fit" value={campaign.stats.title_fit ?? 0} />
          </div>
        ) : (
          <EmptyPanel
            title="No results yet"
            description="Upload the leads CSV and the ICP PDF to start qualification. Progress and summary metrics will appear here."
          />
        )
      ) : null}

      {active === "prompts" ? (
        <EmptyPanel
          title="No prompts yet"
          description="Company-fit and title-fit prompts are generated from the ICP once the CSV import completes."
        />
      ) : null}

      {active === "files" ? (
        <EmptyPanel
          title="No files yet"
          description="The uploaded leads CSV and ICP PDF will be listed here with their sizes."
        />
      ) : null}

      {active === "leads" ? (
        <EmptyPanel
          title="No leads yet"
          description="Cleaned leads and their company/title fit results will appear here after processing."
        />
      ) : null}
    </div>
  );
}
