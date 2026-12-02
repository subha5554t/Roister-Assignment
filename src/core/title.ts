import { normalizeWhitespace } from "./text";

/**
 * Cache key for title-fit results. Case/whitespace variations collapse;
 * meaningful qualifiers (`|`, `&`, regions, seniority words) are preserved.
 */
export function normalizeTitleKey(raw: string | null | undefined): string {
  return normalizeWhitespace(raw)
    .toLowerCase()
    .replace(/[.,;:]+$/u, "")
    .trim();
}
