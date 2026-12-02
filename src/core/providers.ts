/**
 * Public mailbox providers listed in the assignment. The exception (company
 * domain is the same as the provider) lives in `domain.ts` because it needs
 * the company domain.
 */
export const PERSONAL_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "ymail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "protonmail.com",
  "proton.me",
]);

export function isPersonalEmailDomain(domain: string | null | undefined): boolean {
  return PERSONAL_EMAIL_DOMAINS.has((domain ?? "").trim().toLowerCase());
}
