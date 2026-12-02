/**
 * Campaign status vocabulary shared by the API and the UI. Kept independent of
 * the Drizzle schema so client components never import server code.
 */
export const CAMPAIGN_STATUSES = [
  "draft",
  "importing",
  "cleaning",
  "prompting",
  "company_fit",
  "title_fit",
  "finalizing",
  "paused",
  "stopping",
  "failed",
  "completed",
  "completed_with_errors",
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export type StatusTone = "success" | "processing" | "warning" | "danger" | "neutral";

const STATUS_TONES: Record<CampaignStatus, StatusTone> = {
  draft: "neutral",
  importing: "processing",
  cleaning: "processing",
  prompting: "processing",
  company_fit: "processing",
  title_fit: "processing",
  finalizing: "processing",
  paused: "warning",
  stopping: "processing",
  failed: "danger",
  completed: "success",
  completed_with_errors: "warning",
};

const STATUS_LABELS: Record<CampaignStatus, string> = {
  draft: "Draft",
  importing: "Processing",
  cleaning: "Processing",
  prompting: "Processing",
  company_fit: "Processing",
  title_fit: "Processing",
  finalizing: "Processing",
  paused: "Paused",
  stopping: "Processing",
  failed: "Failed",
  completed: "Completed",
  completed_with_errors: "Completed with errors",
};

const RUNNING_STATUSES: ReadonlySet<CampaignStatus> = new Set([
  "importing",
  "cleaning",
  "prompting",
  "company_fit",
  "title_fit",
  "finalizing",
]);

export function isCampaignStatus(value: string): value is CampaignStatus {
  return (CAMPAIGN_STATUSES as readonly string[]).includes(value);
}

export function statusTone(status: string): StatusTone {
  return isCampaignStatus(status) ? STATUS_TONES[status] : "neutral";
}

export function statusLabel(status: string): string {
  if (isCampaignStatus(status)) return STATUS_LABELS[status];
  return status
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function isRunningStatus(status: string): boolean {
  return isCampaignStatus(status) && RUNNING_STATUSES.has(status);
}

export function canStopCampaign(status: string): boolean {
  return isRunningStatus(status) && status !== "stopping";
}

export function canResumeCampaign(status: string): boolean {
  return status === "paused";
}
