"use client";

import { use, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, Download, Loader2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FitBadge } from "@/components/fit-badge";
import { StatusBadge } from "@/components/status-badge";
import { PipelineTicker } from "@/components/pipeline-ticker";
import ProcessingStepper from "@/components/processing-stepper";
import { isRunningStatus, type CampaignStatus } from "@/lib/campaign-status";
import { formatNumber } from "@/lib/format";

type LeadRow = {
  id: number;
  rowIndex: number;
  email: string | null;
  firstName: string | null;
  firstNameRaw: string | null;
  lastName: string | null;
  lastNameRaw: string | null;
  title: string | null;
  companyName: string | null;
  companyNameRaw: string | null;
  companyDomain: string | null;
  companyFit: "fit" | "no_fit" | "error" | null;
  titleFit: "fit" | "no_fit" | "error" | null;
  companyFitReason: string | null;
  titleFitReason: string | null;
  status: "active" | "dropped" | "qualified";
  dropReason: string | null;
  dropDetail: string | null;
};

type PromptUsed = {
  kind: "company" | "title";
  version: number;
  source: "generated" | "edited";
  content: string;
};

type LeadsResponse = {
  leads: LeadRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  promptsUsed: {
    company: PromptUsed | null;
    title: PromptUsed | null;
  };
};

type CampaignMeta = {
  status: CampaignStatus;
  stage: string;
  totalRows: number;
  stats: { imported?: number; qualified?: number };
};

const STEPS = ["Import", "Clean", "Company Fit", "Title Fit", "Finalize"];

async function fetchLeads(
  id: string,
  filters: { page: number; companyFit: string; titleFit: string; status: string; search: string },
): Promise<LeadsResponse> {
  const query = new URLSearchParams();
  query.set("page", String(filters.page));
  if (filters.companyFit) query.set("companyFit", filters.companyFit);
  if (filters.titleFit) query.set("titleFit", filters.titleFit);
  if (filters.status) query.set("status", filters.status);
  if (filters.search) query.set("search", filters.search);

  const response = await fetch(`/api/campaigns/${id}/leads?${query.toString()}`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not load the leads table.");
  return (await response.json()) as LeadsResponse;
}

async function fetchCampaignMeta(id: string): Promise<{ campaign: CampaignMeta }> {
  const response = await fetch(`/api/campaigns/${id}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the campaign.");
  return (await response.json()) as { campaign: CampaignMeta };
}

/**
 * The prompt versions that produced this list (spec section 8).
 *
 * The collapsible stays collapsed by default so the table keeps the full
 * width. It says which prompt version scored which kind and lets the user
 * read the instruction that produced the list.
 */
function PromptsUsed({
  promptsUsed,
}: {
  promptsUsed: { company: PromptUsed | null; title: PromptUsed | null } | undefined;
}) {
  if (!promptsUsed) return null;

  const entries = [promptsUsed.company, promptsUsed.title].filter(
    (entry): entry is PromptUsed => entry !== null,
  );

  if (entries.length === 0) return null;

  return (
    <Collapsible className="rounded-lg border bg-card">
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium">
        Prompts used
        <span className="text-xs font-normal text-muted-foreground">
          {entries
            .map((entry) => `${entry.kind === "company" ? "Company" : "Title"}-fit v${entry.version}`)
            .join(" · ")}
        </span>
        <ChevronDown className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-3 border-t px-4 py-3">
          {entries.map((entry) => (
            <details key={entry.kind} className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                {entry.kind === "company" ? "Company-fit" : "Title-fit"} prompt · v{entry.version} ·{" "}
                {entry.source}
              </summary>
              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
                {entry.content}
              </pre>
            </details>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export default function LeadsPage({ params }: { params: Promise<{ id: string }> }) {
  // `params` is a promise in Next 16; a client component unwraps it with `use`.
  const { id } = use(params);

  const [page, setPage] = useState(1);
  const [companyFit, setCompanyFit] = useState("");
  const [titleFit, setTitleFit] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");

  const leadsQuery = useQuery({
    queryKey: ["campaign", id, "leads", page, companyFit, titleFit, status, search],
    queryFn: () => fetchLeads(id, { page, companyFit, titleFit, status, search }),
    placeholderData: (previous) => previous,
  });

  const metaQuery = useQuery({
    queryKey: ["campaign", id],
    queryFn: () => fetchCampaignMeta(id),
  });

  const data = leadsQuery.data;
  const meta = metaQuery.data?.campaign;
  const running = meta ? isRunningStatus(meta.status) : false;

  return (
    <div className="space-y-6">
      <PipelineTicker campaignId={id} active={running} />

      <div className="flex flex-wrap items-center gap-2.5">
        <Button asChild variant="ghost" size="icon-sm" className="-ml-1">
          <Link href="/campaigns" aria-label="Back to campaigns">
            <ArrowLeft className="size-4" aria-hidden="true" />
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">Leads</h1>
        {meta ? <StatusBadge status={meta.status} /> : null}
      </div>

      <ProcessingStepper steps={STEPS} currentStep={meta?.stage ?? "import"} />

      {leadsQuery.isError ? (
        <p className="rounded-lg border border-danger bg-danger/40 px-4 py-3 text-sm" role="alert">
          {leadsQuery.error instanceof Error
            ? leadsQuery.error.message
            : "Could not load the leads."}
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Search
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Email, company or title"
            className="h-9 w-56 rounded-md border bg-background px-3 text-sm text-foreground"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Company fit
          <select
            value={companyFit}
            onChange={(event) => {
              setCompanyFit(event.target.value);
              setPage(1);
            }}
            className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
          >
            <option value="">All</option>
            <option value="fit">Fit</option>
            <option value="no_fit">No fit</option>
            <option value="error">Error</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Title fit
          <select
            value={titleFit}
            onChange={(event) => {
              setTitleFit(event.target.value);
              setPage(1);
            }}
            className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
          >
            <option value="">All</option>
            <option value="fit">Fit</option>
            <option value="no_fit">No fit</option>
            <option value="error">Error</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Status
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
            className="h-9 rounded-md border bg-background px-2 text-sm text-foreground"
          >
            <option value="">All</option>
            <option value="qualified">Qualified</option>
            <option value="active">Active</option>
            <option value="dropped">Dropped</option>
          </select>
        </label>
      </div>

      <PromptsUsed promptsUsed={data?.promptsUsed} />

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40">
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Email</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Name</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Title</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Company</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Company fit</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Title fit</th>
              <th className="p-3 text-left text-xs font-medium text-muted-foreground">Status</th>
            </tr>
          </thead>
          <tbody>
            {leadsQuery.isLoading && !data ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted-foreground">
                  <Loader2 className="mx-auto size-5 animate-spin" aria-hidden="true" />
                </td>
              </tr>
            ) : null}

            {!leadsQuery.isLoading && data && data.leads.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted-foreground">
                  No leads match these filters.
                </td>
              </tr>
            ) : null}

            {data?.leads.map((lead) => (
              <tr key={lead.id} className="border-b last:border-0 hover:bg-muted/30">
                <td className="p-3">
                  {lead.email ? (
                    <a
                      href={`mailto:${lead.email}`}
                      className="text-primary underline-offset-2 hover:underline"
                    >
                      {lead.email}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="p-3">
                  {lead.firstName ?? lead.firstNameRaw ?? "—"} {lead.lastName ?? lead.lastNameRaw ?? ""}
                </td>
                <td className="p-3">{lead.title ?? "—"}</td>
                <td className="p-3">{lead.companyName ?? lead.companyNameRaw ?? "—"}</td>
                <td className="p-3">
                  {lead.companyFit ? (
                    <FitBadge verdict={lead.companyFit} reason={lead.companyFitReason ?? undefined} />
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="p-3">
                  {lead.titleFit ? (
                    <FitBadge verdict={lead.titleFit} reason={lead.titleFitReason ?? undefined} />
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="p-3">
                  <span className="text-xs text-muted-foreground">
                    {lead.status}
                    {lead.dropReason ? ` · ${lead.dropReason.replace(/_/gu, " ")}` : ""}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {formatNumber(data.total)} leads · page {data.page} of {data.totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={data.page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={data.page >= data.totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <Link href={`/campaigns/${id}/overview`}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to overview
          </Link>
        </Button>

        <Button asChild variant="default" size="sm">
          <a href={`/api/campaigns/${id}/export`} download>
            <Download className="size-4" aria-hidden="true" />
            Export CSV
          </a>
        </Button>
      </div>
    </div>
  );
}
