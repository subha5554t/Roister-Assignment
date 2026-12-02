const NUMBER_FORMATTER = new Intl.NumberFormat("en-US");

/**
 * Dates render in the audience's timezone (IST). Formatting in UTC showed the
 * previous day for campaigns created after 05:30 IST.
 */
const DISPLAY_TIME_ZONE = "Asia/Kolkata";

const DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: DISPLAY_TIME_ZONE,
});

/** `12430` -> `12,430`. */
export function formatNumber(value: number | null | undefined): string {
  return NUMBER_FORMATTER.format(value ?? 0);
}

/** `2026-11-29T...` -> `Nov 29, 2026` (rendered in IST). */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return DATE_FORMATTER.format(date);
}

/** `2621440` -> `2.5 MB`. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
