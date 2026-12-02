import { getDomain, parse as parseHost } from "tldts";
import { parseEmail } from "./email";
import { isPersonalEmailDomain } from "./providers";

/**
 * Normalise a website/domain value to a bare lowercase hostname.
 * Accepts `acme.com`, `www.acme.com`, `https://www.acme.com/path`.
 * Returns null for empty values, invalid URLs and IP addresses.
 */
export function extractHostFromWebsite(website: string | null | undefined): string | null {
  const raw = (website ?? "").trim();
  if (!raw) return null;

  // Websites occasionally contain a comma-separated list or trailing notes.
  const first = raw.split(/[\s,;]+/u)[0];
  if (!first) return null;

  const candidate = /^[a-z][a-z0-9+.-]*:\/\//iu.test(first) ? first : `https://${first}`;

  let host: string;
  try {
    host = new URL(candidate).hostname;
  } catch {
    return null;
  }

  host = host.toLowerCase().replace(/\.$/u, "");
  if (host.startsWith("www.")) host = host.slice(4);
  if (!host) return null;

  const parsed = parseHost(host, { allowPrivateDomains: true });
  if (parsed.isIp) return null;

  return host;
}

/**
 * Registrable domain (eTLD+1), e.g. `mail.acme.co.uk` -> `acme.co.uk`.
 * Returns null for IPs, single-label hosts and invalid values.
 */
export function registrableDomain(value: string | null | undefined): string | null {
  const host = extractHostFromWebsite(value);
  if (!host) return null;

  const parsed = parseHost(host, { allowPrivateDomains: true });
  if (parsed.isIp) return null;

  return getDomain(host, { allowPrivateDomains: true }) ?? null;
}

/**
 * Registrable-domain label without the public suffix, e.g.
 * `acme.co.uk` -> `acme`, `mail.acme.co.uk` -> `acme`.
 */
export function registrableLabel(value: string | null | undefined): string | null {
  const domain = registrableDomain(value);
  if (!domain) return null;
  const label = domain.split(".")[0]?.toLowerCase();
  return label || null;
}

export function emailDomain(email: string | null | undefined): string | null {
  return parseEmail(email)?.domain ?? null;
}

export function emailLabel(email: string | null | undefined): string | null {
  const domain = emailDomain(email);
  return domain ? registrableLabel(domain) : null;
}

/**
 * Strict spec rule: compare the registrable-domain label (not the full host).
 * `acme.io` matches `acme.com`; `otherco.com` does not.
 */
export function emailBelongsToCompany(
  email: string | null | undefined,
  companyWebsite: string | null | undefined,
): boolean {
  const emailLbl = emailLabel(email);
  const companyLbl = registrableLabel(companyWebsite);
  return emailLbl !== null && companyLbl !== null && emailLbl === companyLbl;
}

/**
 * Personal-provider check, including the exception: if the company domain is
 * the same registrable domain as the email provider, the address is kept.
 */
export function isPersonalEmail(
  email: string | null | undefined,
  companyWebsite: string | null | undefined,
): boolean {
  const domain = emailDomain(email);
  if (!domain) return false;

  const registrableEmailDomain = registrableDomain(domain);
  const personal =
    isPersonalEmailDomain(domain) ||
    (registrableEmailDomain !== null && isPersonalEmailDomain(registrableEmailDomain));
  if (!personal) return false;

  const companyDomain = registrableDomain(companyWebsite);
  return !(companyDomain !== null && registrableEmailDomain !== null && companyDomain === registrableEmailDomain);
}

export type DomainCheckFailure =
  | { ok: false; reason: "personal_email" }
  | {
      ok: false;
      reason: "domain_mismatch";
      detail?: "no_company_domain" | "invalid_email";
    };

export type DomainCheckResult = { ok: true } | DomainCheckFailure;

/**
 * Post-fit check order from the spec: personal email first, then domain match.
 * A lead is counted exactly once.
 */
export function checkEmailCompanyDomain(
  email: string | null | undefined,
  companyWebsite: string | null | undefined,
): DomainCheckResult {
  const domain = emailDomain(email);
  if (!domain) {
    return { ok: false, reason: "domain_mismatch", detail: "invalid_email" };
  }

  if (isPersonalEmail(email, companyWebsite)) {
    return { ok: false, reason: "personal_email" };
  }

  const companyDomain = registrableDomain(companyWebsite);
  if (!companyDomain) {
    return { ok: false, reason: "domain_mismatch", detail: "no_company_domain" };
  }

  const emailLbl = registrableLabel(domain);
  const companyLbl = registrableLabel(companyDomain);
  if (!emailLbl || !companyLbl || emailLbl !== companyLbl) {
    return { ok: false, reason: "domain_mismatch" };
  }

  return { ok: true };
}
