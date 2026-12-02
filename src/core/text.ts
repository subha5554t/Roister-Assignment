/** Collapse all whitespace runs to single spaces and trim the ends. */
export function normalizeWhitespace(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/gu, " ").trim();
}

/** True when the value contains at least one non-whitespace character. */
export function hasText(value: string | null | undefined): boolean {
  return normalizeWhitespace(value).length > 0;
}

export function firstWord(value: string): string {
  const normalized = normalizeWhitespace(value);
  if (!normalized) return "";
  return normalized.split(" ")[0] ?? "";
}

export function words(value: string): string[] {
  const normalized = normalizeWhitespace(value);
  return normalized ? normalized.split(" ") : [];
}
