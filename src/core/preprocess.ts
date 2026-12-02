import { buildCompanyKey, cleanCompanyName } from "./company-name";
import type { HeaderMapping } from "./csv-columns";
import {
  extractHostFromWebsite,
  registrableDomain,
  registrableLabel,
} from "./domain";
import { isMalformedEmail, normalizeEmail, parseEmail } from "./email";
import { extractLeadFields, type ExtractedLeadFields } from "./lead-fields";
import { cleanFirstName, cleanLastName } from "./names";
import { normalizeTitleKey } from "./title";

export type PreprocessDropReason = "blank_email" | "malformed_email" | "duplicate_email";
export type CsvRow = Readonly<Record<string, string | null | undefined>>;

export type PreprocessedLead = {
  rowIndex: number;
  raw: CsvRow;
  emailRaw: string;
  emailNorm: string;
  emailDomain: string | null;
  emailLabel: string | null;
  firstNameClean: string;
  lastNameClean: string;
  companyNameClean: string;
  companyDomain: string | null;
  companyLabel: string | null;
  companyKey: string;
  titleKey: string;
  fields: ExtractedLeadFields;
  status: "active" | "dropped";
  dropReason: PreprocessDropReason | null;
};

export type PreprocessResult = {
  total: number;
  blank: number;
  malformed: number;
  duplicate: number;
  kept: number;
  leads: PreprocessedLead[];
};

/**
 * Pure preprocessing stage.
 *
 * Order is spec-critical: blank -> malformed -> duplicate. Duplicates are
 * detected only among valid emails, and the first occurrence in file order is
 * kept. Every input row is returned (with `status`/`dropReason`) so the UI can
 * show the full audit trail.
 */
export function preprocessRows(
  rows: readonly CsvRow[],
  mapping: HeaderMapping,
  options: { startRow?: number } = {},
): PreprocessResult {
  const startRow = options.startRow ?? 0;
  const seenEmails = new Set<string>();
  const leads: PreprocessedLead[] = [];

  let blank = 0;
  let malformed = 0;
  let duplicate = 0;

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const raw = rows[rowIndex] ?? {};
    const absoluteRowIndex = startRow + rowIndex;
    const fields = extractLeadFields(raw, mapping);
    const emailRaw = fields.emailRaw;
    const emailNorm = normalizeEmail(emailRaw);

    let status: "active" | "dropped" = "active";
    let dropReason: PreprocessDropReason | null = null;

    if (emailNorm.length === 0) {
      blank += 1;
      status = "dropped";
      dropReason = "blank_email";
    } else if (isMalformedEmail(emailNorm)) {
      malformed += 1;
      status = "dropped";
      dropReason = "malformed_email";
    } else if (seenEmails.has(emailNorm)) {
      duplicate += 1;
      status = "dropped";
      dropReason = "duplicate_email";
    } else {
      seenEmails.add(emailNorm);
    }

    const parsedEmail = parseEmail(emailNorm);
    const emailDomain = parsedEmail?.domain ?? null;
    const emailLabel = emailDomain ? registrableLabel(emailDomain) : null;

    const companyHost = extractHostFromWebsite(fields.companyWebsiteRaw);
    const companyDomain = companyHost ? registrableDomain(companyHost) : null;
    const companyLabel = companyDomain ? registrableLabel(companyDomain) : null;

    const firstNameClean = cleanFirstName(fields.firstNameRaw);
    const lastNameClean = cleanLastName(fields.lastNameRaw);
    const companyNameClean = cleanCompanyName(fields.companyNameRaw);
    const companyKey = buildCompanyKey({
      companyNameClean,
      companyDomainLabel: companyLabel,
      accountId: fields.accountIdRaw,
      rowIndex: absoluteRowIndex,
    });
    const titleKey = normalizeTitleKey(fields.titleRaw);

    leads.push({
      rowIndex: absoluteRowIndex,
      raw,
      emailRaw,
      emailNorm,
      emailDomain,
      emailLabel,
      firstNameClean,
      lastNameClean,
      companyNameClean,
      companyDomain,
      companyLabel,
      companyKey,
      titleKey,
      fields,
      status,
      dropReason,
    });
  }

  return {
    total: rows.length,
    blank,
    malformed,
    duplicate,
    kept: rows.length - blank - malformed - duplicate,
    leads,
  };
}
