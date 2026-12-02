"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AlertCircle, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  PIPELINE_SETTING_BOUNDS,
  pipelineSettingsSchema,
  type PipelineSettings,
} from "@/lib/pipeline-settings";

type SettingsPayload = {
  provider: string;
  model: string;
  settings: PipelineSettings;
  limits: {
    maxCsvRows: number;
    maxIcpBytes: number;
  };
};

function providerLabel(provider: string): string {
  if (provider === "mock") return "Mock (no external calls)";
  if (provider === "openai-compatible") return "OpenAI-compatible";
  return provider;
}

async function fetchSettings(): Promise<SettingsPayload> {
  const response = await fetch("/api/settings", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load settings");
  return (await response.json()) as SettingsPayload;
}

async function saveSettings(settings: PipelineSettings): Promise<PipelineSettings> {
  const response = await fetch("/api/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  });

  if (!response.ok) {
    let message = "Failed to save settings";
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep the default message
    }
    throw new Error(message);
  }

  const body = (await response.json()) as { settings: PipelineSettings };
  return body.settings;
}

export function SettingsView() {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const [formError, setFormError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: saveSettings,
    onSuccess: (settings) => {
      toast.success("Settings saved");
      queryClient.setQueryData<SettingsPayload>(["settings"], (current) =>
        current ? { ...current, settings } : current,
      );
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const data = settingsQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Model connection and processing limits for this workspace.
        </p>
      </div>

      {settingsQuery.isError ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-danger bg-danger/40 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 size-4 text-danger-foreground" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium text-danger-foreground">
                Couldn&apos;t load settings
              </p>
              <p className="mt-0.5 text-sm text-danger-foreground/80">
                {settingsQuery.error instanceof Error
                  ? settingsQuery.error.message
                  : "Please try again."}
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => void settingsQuery.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}

      {settingsQuery.isLoading ? (
        <div className="space-y-4">
          <div className="rounded-lg border bg-card p-5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-4 h-4 w-full max-w-md" />
            <Skeleton className="mt-2 h-4 w-40" />
          </div>
          <div className="rounded-lg border bg-card p-5">
            <Skeleton className="h-4 w-32" />
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          </div>
        </div>
      ) : data ? (
        <>
          <section className="rounded-lg border bg-card">
            <div className="border-b px-5 py-4">
              <h2 className="text-sm font-semibold">AI Provider</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Read-only. Configure LLM_PROVIDER, LLM_BASE_URL and LLM_MODEL in the
                environment.
              </p>
            </div>
            <dl className="divide-y">
              <div className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                <dt className="text-muted-foreground">Provider</dt>
                <dd className="font-medium">{providerLabel(data.provider)}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                <dt className="text-muted-foreground">Model</dt>
                <dd className="font-medium">{data.model}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                <dt className="text-muted-foreground">Max CSV rows</dt>
                <dd className="font-medium tabular-nums">{data.limits.maxCsvRows}</dd>
              </div>
            </dl>
          </section>

          <form
            key={`${data.settings.companyBatchSize}-${data.settings.titleBatchSize}-${data.settings.concurrency}`}
            className="rounded-lg border bg-card"
            onSubmit={(event) => {
              event.preventDefault();
              const formData = new FormData(event.currentTarget);
              const parsed = pipelineSettingsSchema.safeParse({
                companyBatchSize: Number(formData.get("companyBatchSize")),
                titleBatchSize: Number(formData.get("titleBatchSize")),
                concurrency: Number(formData.get("concurrency")),
              });

              if (!parsed.success) {
                setFormError("Enter whole numbers within the allowed ranges.");
                return;
              }

              setFormError(null);
              saveMutation.mutate(parsed.data);
            }}
          >
            <div className="border-b px-5 py-4">
              <h2 className="text-sm font-semibold">Processing</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Batch sizes cap how many companies or titles go into one model request.
                Concurrency caps parallel requests.
              </p>
            </div>

            <div className="grid gap-5 px-5 py-5 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="companyBatchSize">Company batch size</Label>
                <Input
                  id="companyBatchSize"
                  name="companyBatchSize"
                  type="number"
                  inputMode="numeric"
                  required
                  min={PIPELINE_SETTING_BOUNDS.companyBatchSize.min}
                  max={PIPELINE_SETTING_BOUNDS.companyBatchSize.max}
                  defaultValue={data.settings.companyBatchSize}
                />
                <p className="text-xs text-muted-foreground">1–100</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="titleBatchSize">Title batch size</Label>
                <Input
                  id="titleBatchSize"
                  name="titleBatchSize"
                  type="number"
                  inputMode="numeric"
                  required
                  min={PIPELINE_SETTING_BOUNDS.titleBatchSize.min}
                  max={PIPELINE_SETTING_BOUNDS.titleBatchSize.max}
                  defaultValue={data.settings.titleBatchSize}
                />
                <p className="text-xs text-muted-foreground">1–200</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="concurrency">Concurrency</Label>
                <Input
                  id="concurrency"
                  name="concurrency"
                  type="number"
                  inputMode="numeric"
                  required
                  min={PIPELINE_SETTING_BOUNDS.concurrency.min}
                  max={PIPELINE_SETTING_BOUNDS.concurrency.max}
                  defaultValue={data.settings.concurrency}
                />
                <p className="text-xs text-muted-foreground">1–20</p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t px-5 py-3">
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {formError ?? "Changes apply to the next processing run."}
              </p>
              <Button type="submit" size="lg" disabled={saveMutation.isPending}>
                <Save className="size-4" aria-hidden="true" />
                {saveMutation.isPending ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </form>
        </>
      ) : null}
    </div>
  );
}
