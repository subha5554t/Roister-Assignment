/**
 * Email rules from the assignment:
 * - trim + lowercase for comparison
 * - exactly one `@`
 * - non-empty local part
 * - domain has at least one dot and a TLD of at least 2 characters
 * - no whitespace
 *
 * The extra label checks reject trailing/leading dots and empty labels
 * (`a@b..com`, `a@acme.com.`), which the broad regex would otherwise accept.
 */
const BASIC_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/iu;
const TLD_PATTERN = /^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/iu;

export function normalizeEmail(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}

export function isBlankEmail(raw: string | null | undefined): boolean {
  return normalizeEmail(raw).length === 0;
}

export function isMalformedEmail(raw: string | null | undefined): boolean {
  const email = normalizeEmail(raw);
  if (!email) return false; // blank is counted separately, before malformed

  if (!BASIC_EMAIL_PATTERN.test(email)) return true;

  const parts = email.split("@");
  if (parts.length !== 2) return true;

  const [local, domain] = parts;
  if (!local || !domain) return true;

  // Reject obvious local-part noise that is not a real mailbox.
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return true;

  const labels = domain.split(".");
  if (labels.length < 2) return true;
  if (labels.some((label) => label.length === 0)) return true;
  if (!labels.every((label) => DOMAIN_LABEL_PATTERN.test(label))) return true;

  const tld = labels[labels.length - 1];
  return !TLD_PATTERN.test(tld);
}

export type ParsedEmail = {
  normalized: string;
  local: string;
  domain: string;
};

export function parseEmail(raw: string | null | undefined): ParsedEmail | null {
  if (isBlankEmail(raw) || isMalformedEmail(raw)) return null;
  const normalized = normalizeEmail(raw);
  const [local, domain] = normalized.split("@");
  return { normalized, local, domain };
}
