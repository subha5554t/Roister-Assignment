"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FileDropzone } from "@/components/file-dropzone";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { importCsvFile, type ImportProgress } from "@/lib/csv-import";
import { formatNumber } from "@/lib/format";

const MAX_CSV_BYTES = 25 * 1024 * 1024;
const MAX_ICP_BYTES = 4 * 1024 * 1024;
const NAME_MAX = 120;

type Phase = "idle" | "creating" | "importing" | "starting" | "error";

type FileErrors = { csv: string | null; icp: string | null };

function validateCsv(file: File | null): string | null {
  if (!file) return null;
  if (!file.name.toLowerCase().endsWith(".csv")) return "Choose a .csv file.";
  if (file.size === 0) return "The CSV file is empty.";
  if (file.size > MAX_CSV_BYTES) return "The CSV must be 25 MB or smaller.";
  return null;
}

function validateIcp(file: File | null): string | null {
  if (!file) return null;
  if (!file.name.toLowerCase().endsWith(".pdf")) return "Choose a .pdf file.";
  if (file.size === 0) return "The PDF file is empty.";
  if (file.size > MAX_ICP_BYTES) return "The ICP PDF must be 4 MB or smaller.";
  return null;
}

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // fall through
  }
  return fallback;
}

async function createCampaignRequest(name: string, icp: File): Promise<string> {
  const form = new FormData();
  form.set("name", name);
  form.set("icp", icp);

  const response = await fetch("/api/campaigns", { method: "POST", body: form });
  if (!response.ok) {
    throw new Error(await readError(response, "Could not create the campaign"));
  }

  const body = (await response.json()) as { campaign: { id: string } };
  return body.campaign.id;
}

export function CreateCampaignForm() {
  const router = useRouter();

  const [name, setName] = useState("");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [icpFile, setIcpFile] = useState<File | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<FileErrors>({ csv: null, icp: null });
  const [formError, setFormError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<ImportProgress | null>(null);

  const busy = phase === "creating" || phase === "importing" || phase === "starting";
  // Once the campaign exists the name and files must not change: a retry has to
  // resume the same import, otherwise row indexes from a different file would
  // collide with rows already stored.
  const locked = busy || createdId !== null;
  const trimmedName = name.trim();
  const nameValid = trimmedName.length > 0 && trimmedName.length <= NAME_MAX;
  const csvValid = csvFile !== null && validateCsv(csvFile) === null;
  const icpValid = icpFile !== null && validateIcp(icpFile) === null;
  const canSubmit = nameValid && csvValid && icpValid && !busy;

  const handleCsv = (file: File) => {
    setCsvFile(file);
    setFileErrors((current) => ({ ...current, csv: validateCsv(file) }));
  };

  const handleIcp = (file: File) => {
    setIcpFile(file);
    setFileErrors((current) => ({ ...current, icp: validateIcp(file) }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const csvError = validateCsv(csvFile);
    const icpError = validateIcp(icpFile);
    setFileErrors({ csv: csvError, icp: icpError });

    if (!nameValid || csvError || icpError || !csvFile || !icpFile) {
      setFormError(
        !nameValid
          ? "Enter a campaign name."
          : "Fix the file errors below before creating the campaign.",
      );
      return;
    }

    setFormError(null);

    try {
      let campaignId = createdId;

      if (!campaignId) {
        setPhase("creating");
        campaignId = await createCampaignRequest(trimmedName, icpFile);
        setCreatedId(campaignId);
      }

      setPhase("importing");
      await importCsvFile({
        campaignId,
        file: csvFile,
        onProgress: setProgress,
      });

      setPhase("starting");
      router.push(`/campaigns/${campaignId}`);
      router.refresh();
    } catch (error) {
      setPhase("error");
      setFormError(error instanceof Error ? error.message : "Import failed. Please try again.");
    }
  };

  const percent =
    progress && progress.totalRows > 0
      ? Math.round((progress.sentRows / progress.totalRows) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Create Campaign</h1>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        <div className="space-y-6">
          <div className="space-y-1.5">
            <Label htmlFor="campaign-name">Campaign Name</Label>
            <Input
              id="campaign-name"
              name="name"
              value={name}
              maxLength={NAME_MAX}
              placeholder="e.g. Honeybadger – Tech Companies"
              autoComplete="off"
              disabled={locked}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={!nameValid && name.length > 0}
            />
            {name.length > NAME_MAX ? (
              <p className="text-xs text-danger-foreground" role="alert">
                Campaign name must be {NAME_MAX} characters or fewer.
              </p>
            ) : null}
          </div>

          <FileDropzone
            id="leads-csv"
            label="Upload Leads CSV"
            description="your CSV"
            hint="CSV (up to ~30,000 rows)"
            accept=".csv,text/csv"
            file={csvFile}
            onFile={handleCsv}
            onRemove={() => {
              setCsvFile(null);
              setFileErrors((current) => ({ ...current, csv: null }));
            }}
            error={fileErrors.csv}
            disabled={locked}
          />

          <FileDropzone
            id="icp-pdf"
            label="Upload ICP (PDF)"
            description="your ICP"
            hint="PDF (ICP / Targeting Definition)"
            accept=".pdf,application/pdf"
            file={icpFile}
            onFile={handleIcp}
            onRemove={() => {
              setIcpFile(null);
              setFileErrors((current) => ({ ...current, icp: null }));
            }}
            error={fileErrors.icp}
            disabled={locked}
          />
        </div>

        {busy ? (
          <div className="space-y-2 rounded-lg border bg-card px-4 py-3" aria-live="polite">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 font-medium">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {phase === "creating"
                  ? "Creating campaignâ€¦"
                  : phase === "starting"
                    ? "Starting qualificationâ€¦"
                    : "Importing leadsâ€¦"}
              </span>
              {progress ? (
                <span className="tabular-nums text-muted-foreground">
                  {formatNumber(progress.sentRows)} / {formatNumber(progress.totalRows)}
                </span>
              ) : null}
            </div>
            <Progress value={phase === "importing" ? percent : 100} aria-label="CSV import progress" />
          </div>
        ) : null}

        {createdId && phase === "error" ? (
          <p className="text-sm text-muted-foreground">
            The campaign was created. Retrying resumes the same import.
          </p>
        ) : null}

        {formError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-danger bg-danger/40 px-4 py-3"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-danger-foreground" aria-hidden="true" />
            <p className="text-sm text-danger-foreground">{formError}</p>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => router.push("/campaigns")}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={!canSubmit}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            Create Campaign
          </Button>
        </div>
      </form>
    </div>
  );
}
