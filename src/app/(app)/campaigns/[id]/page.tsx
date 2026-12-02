import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { Button } from "@/components/ui/button";
import { CampaignTabs } from "@/components/campaigns/campaign-tabs";
import { PipelineTicker } from "@/components/pipeline-ticker";
import { StatCard } from "@/components/stat-card";
import { StatusBadge } from "@/components/status-badge";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { campaignFiles, prompts } from "@/server/db/schema";
import { isRunningStatus } from "@/lib/campaign-status";
import { formatFileSize } from "@/lib/format";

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

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card">
      <h2 className="border-b px-4 py-3 text-sm font-semibold">{title}</h2>
      <div className="p-4">{children}</div>
    </section>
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

  const db = getDb();
  const campaign = await getCampaign(db, id);
  if (!campaign) notFound();

  const imported = campaign.stats.imported ?? campaign.totalRows;
  const hasResults = imported > 0;
  const stats = campaign.stats;

  const files =
    active === "files"
      ? await db
          .select({
            id: campaignFiles.id,
            kind: campaignFiles.kind,
            filename: campaignFiles.filename,
            sizeBytes: campaignFiles.sizeBytes,
            rowCount: campaignFiles.rowCount,
            createdAt: campaignFiles.createdAt,
          })
          .from(campaignFiles)
          .where(eq(campaignFiles.campaignId, id))
          .orderBy(desc(campaignFiles.createdAt))
      : [];

  const campaignPrompts =
    active === "prompts"
      ? await db
          .select({
            id: prompts.id,
            kind: prompts.kind,
            version: prompts.version,
            content: prompts.content,
            source: prompts.source,
            createdAt: prompts.createdAt,
          })
          .from(prompts)
          .where(eq(prompts.campaignId, id))
          .orderBy(desc(prompts.version))
      : [];

  return (
    <div className="space-y-6">
      <PipelineTicker campaignId={campaign.id} active={isRunningStatus(campaign.status)} />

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
            <StatCard label="Dropped — blank" value={stats.blank_email ?? 0} />
            <StatCard label="Dropped — malformed" value={stats.malformed_email ?? 0} />
            <StatCard label="Dropped — duplicate" value={stats.duplicate_email ?? 0} />
            <StatCard label="After Cleaning" value={stats.after_cleaning ?? 0} />
            <StatCard label="Company Fit" value={stats.company_fit ?? 0} tone="success" />
            <StatCard label="Company No Fit" value={stats.company_no_fit ?? 0} />
            <StatCard label="Title Fit" value={stats.title_fit ?? 0} tone="success" />
            <StatCard label="Title No Fit" value={stats.title_no_fit ?? 0} />
            <StatCard label="Dropped — personal email" value={stats.personal_email ?? 0} />
            <StatCard label="Dropped — domain mismatch" value={stats.domain_mismatch ?? 0} />
            <StatCard label="Final Qualified" value={stats.qualified ?? 0} tone="success" />
          </div>
        ) : (
          <EmptyPanel
            title="No results yet"
            description="Upload the leads CSV and the ICP PDF to start qualification. Progress and summary metrics will appear here."
          />
        )
      ) : null}

      {active === "prompts" ? (
        campaignPrompts.length === 0 ? (
          <EmptyPanel
            title="No prompts yet"
            description="Company-fit and title-fit prompts are generated from the ICP once the CSV import completes."
          />
        ) : (
          <div className="space-y-4">
            {campaignPrompts.map((prompt) => (
              <Panel
                key={prompt.id}
                title={`${prompt.kind === "company" ? "Company" : "Title"}-fit prompt · v${prompt.version} · ${prompt.source}`}
              >
                <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-xs leading-relaxed">
                  {prompt.content}
                </pre>
              </Panel>
            ))}
          </div>
        )
      ) : null}

      {active === "files" ? (
        files.length === 0 ? (
          <EmptyPanel
            title="No files yet"
            description="The uploaded leads CSV and ICP PDF will be listed here with their sizes."
          />
        ) : (
          <Panel title="Campaign files">
            <ul className="divide-y">
              {files.map((file) => (
                <li key={file.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{file.filename}</p>
                    <p className="text-xs text-muted-foreground">
                      {file.kind.toUpperCase()} · {formatFileSize(file.sizeBytes)}
                      {file.rowCount !== null ? ` · ${file.rowCount.toLocaleString("en-US")} rows` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        )
      ) : null}

      {active === "leads" ? (
        <div className="rounded-lg border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Qualified leads</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {stats.qualified ?? 0} qualified of {imported} imported.
              </p>
            </div>
            <Button asChild size="sm">
              <Link href={`/campaigns/${campaign.id}/leads`}>Open results table</Link>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
