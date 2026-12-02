"use client";

import { use, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, Loader2, Pause, Play } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/stat-card";
import { StatusBadge } from "@/components/status-badge";
import { PipelineTicker } from "@/components/pipeline-ticker";
import ProcessingStepper from "@/components/processing-stepper";
import { isRunningStatus, type CampaignStatus } from "@/lib/campaign-status";
import { formatNumber } from "@/lib/format";

type OverviewStats = {
  imported?: number;
  blank_email?: number;
  malformed_email?: number;
  duplicate_email?: number;
  after_cleaning?: number;
  company_fit?: number;
  company_no_fit?: number;
  company_errors?: number;
  title_fit?: number;
  title_no_fit?: number;
  title_errors?: number;
  personal_email?: number;
  domain_mismatch?: number;
  qualified?: number;
};

type PromptUsed = {
  kind: "company" | "title";
  version: number;
  source: "generated" | "edited";
  content: string;
};

type OverviewResponse = {
  campaign: {
    id: string;
    name: string;
    status: CampaignStatus;
    stage: string;
    totalRows: number;
    stats: OverviewStats;
    lastError?: string | null;
  };
  promptsUsed: {
    company: PromptUsed | null;
    title: PromptUsed | null;
  };
};

const STEPS = ["Import", "Clean", "Company Fit", "Title Fit", "Finalize"];

async function fetchOverview(id: string): Promise<OverviewResponse> {
  const response = await fetch(`/api/campaigns/${id}/overview`, { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the campaign overview.");
  return (await response.json()) as OverviewResponse;
}

export default function OverviewPage({ params }: { params: Promise<{ id: string }> }) {
  // `params` is a promise in Next 16; a client component unwraps it with `use`.
  const { id } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ["campaign", id, "overview"],
    queryFn: () => fetchOverview(id),
    refetchInterval: (query) => {
      const status = query.state.data?.campaign.status;
      return status && isRunningStatus(status) ? 2_000 : false;
    },
  });

  const actionMutation = useMutation({
    mutationFn: async (action: "stop" | "resume") => {
      const response = await fetch(`/api/campaigns/${id}/${action}`, { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Could not ${action} the campaign.`);
      }
    },
    onSuccess: async (_data, action) => {
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ["campaign", id] });
      void action;
    },
    onError: (error: Error) => {
      setActionError(error.message);
    },
  });

  const state = overviewQuery.data?.campaign;
  const running = state ? isRunningStatus(state.status) : false;
  const paused = state?.status === "paused";

  const stats = state?.stats ?? {};
  const imported = stats.imported ?? state?.totalRows ?? 0;

  const promptsUsed = [
    overviewQuery.data?.promptsUsed.company,
    overviewQuery.data?.promptsUsed.title,
  ].filter((entry): entry is PromptUsed => Boolean(entry));

  return (
    <div className="space-y-6">
      <PipelineTicker campaignId={id} active={running} />

      <div className="flex flex-wrap items-center gap-2.5">
        <Button asChild variant="ghost" size="icon-sm" className="-ml-1">
          <Link href="/campaigns" aria-label="Back to campaigns">
            <ArrowLeft className="size-4" aria-hidden="true" />
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold tracking-tight">Processing</h1>
        {state ? <StatusBadge status={state.status} /> : null}
      </div>

      {overviewQuery.isError ? (
        <p className="rounded-lg border border-danger bg-danger/40 px-4 py-3 text-sm" role="alert">
          {overviewQuery.error instanceof Error
            ? overviewQuery.error.message
            : "Could not load the campaign."}
        </p>
      ) : null}

      {actionError ? (
        <p className="rounded-lg border border-danger bg-danger/40 px-4 py-3 text-sm" role="alert">
          {actionError}
        </p>
      ) : null}

      {state?.lastError ? (
        <p className="rounded-lg border border-danger bg-danger/40 px-4 py-3 text-sm" role="alert">
          {state.lastError}
        </p>
      ) : null}

      <ProcessingStepper steps={STEPS} currentStep={state?.stage ?? "import"} />

      {running ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Processing — this page keeps the job moving automatically.
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total Leads" value={imported} />
        <StatCard label="Imported" value={stats.imported ?? 0} />
        <StatCard label="After Cleaning" value={stats.after_cleaning ?? 0} />
        <StatCard label="Company Fit" value={stats.company_fit ?? 0} tone="success" />
        <StatCard label="Company No Fit" value={stats.company_no_fit ?? 0} />
        <StatCard label="Title Fit" value={stats.title_fit ?? 0} tone="success" />
        <StatCard label="Title No Fit" value={stats.title_no_fit ?? 0} />
        <StatCard label="Final Qualified" value={stats.qualified ?? 0} tone="success" />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Dropped — blank" value={stats.blank_email ?? 0} />
        <StatCard label="Dropped — malformed" value={stats.malformed_email ?? 0} />
        <StatCard label="Dropped — duplicate" value={stats.duplicate_email ?? 0} />
        <StatCard label="Dropped — personal email" value={stats.personal_email ?? 0} />
        <StatCard label="Dropped — domain mismatch" value={stats.domain_mismatch ?? 0} />
        <StatCard label="Company errors" value={stats.company_errors ?? 0} />
        <StatCard label="Title errors" value={stats.title_errors ?? 0} />
      </div>

      {/* The prompt versions that produced this list (master plan section 4). */}
      {promptsUsed.length > 0 ? (
        <section className="rounded-lg border bg-card">
          <h2 className="border-b px-4 py-3 text-sm font-semibold">Prompts used</h2>
          <div className="space-y-2 p-4">
            {promptsUsed.map((entry) => (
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
        </section>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <Link href="/campaigns">
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to campaigns
          </Link>
        </Button>

        {running ? (
          <Button
            variant="outline"
            size="sm"
            disabled={actionMutation.isPending}
            onClick={() => actionMutation.mutate("stop")}
          >
            <Pause className="size-4" aria-hidden="true" />
            Stop
          </Button>
        ) : null}

        {paused ? (
          <Button
            variant="default"
            size="sm"
            disabled={actionMutation.isPending}
            onClick={() => actionMutation.mutate("resume")}
          >
            <Play className="size-4" aria-hidden="true" />
            Resume
          </Button>
        ) : null}

        <Button asChild variant="default" size="sm">
          <Link href={`/campaigns/${id}/leads`}>
            <Download className="size-4" aria-hidden="true" />
            View Results
          </Link>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          disabled={actionMutation.isPending}
          onClick={() => router.refresh()}
        >
          Refresh
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        {formatNumber(imported)} leads imported · {formatNumber(stats.qualified ?? 0)} qualified.
      </p>
    </div>
  );
}
