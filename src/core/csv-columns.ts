import { normalizeWhitespace } from "./text";

export const LEAD_FIELDS = [
  "firstName",
  "lastName",
  "fullName",
  "title",
  "email",
  "organization",
  "companyName",
  "companyNameForEmails",
  "companyWebsite",
  "companyIndustry",
  "companyIndustryTags",
  "companyDescription",
  "companyProducts",
  "companyEmployeeCount",
  "companyHeadcountGrowth",
  "companySize",
  "companyCountry",
  "companyState",
  "companyCity",
  "companyType",
  "companyFounded",
  "companyRevenue",
  "companyFunding",
  "accountId",
  "seniority",
  "department",
  "personLinkedIn",
  "mobilePhone",
] as const;

export type LeadField = (typeof LEAD_FIELDS)[number];
export type HeaderMapping = Partial<Record<LeadField, string>>;

/**
 * Aliases are checked in order, so the most specific header wins. For example
 * `company country` is preferred over the person-level `country` fallback.
 */
export const HEADER_ALIASES: Readonly<Record<LeadField, readonly string[]>> = {
  firstName: ["first name", "firstname", "first", "given name"],
  lastName: ["last name", "lastname", "last", "surname", "family name"],
  fullName: ["full name", "fullname", "name"],
  title: ["title", "job title", "position", "role"],
  email: ["email", "email address", "e mail", "work email", "business email"],
  organization: ["organization", "organisation", "company", "employer"],
  companyName: ["company name", "company legal name", "company"],
  companyNameForEmails: ["company name for emails", "company name for email", "email company name"],
  companyWebsite: [
    "company website",
    "company web site",
    "website",
    "web site",
    "company domain",
    "company url",
    "domain",
    "url",
  ],
  companyIndustry: ["company industry", "industry"],
  companyIndustryTags: ["company industry tags", "industry tags"],
  companyDescription: ["company description", "description", "about company", "about"],
  companyProducts: [
    "company product and services",
    "company products",
    "company services",
    "products",
    "services",
  ],
  companyEmployeeCount: ["company employee count", "employee count", "employees", "company employees"],
  companyHeadcountGrowth: [
    "company total headcount growth (12 months)",
    "company headcount growth",
    "headcount growth",
    "employee growth",
  ],
  companySize: ["company size", "company headcount", "headcount", "size"],
  companyCountry: ["company country", "country"],
  companyState: ["company state", "state"],
  companyCity: ["company city", "city"],
  companyType: ["company type"],
  companyFounded: ["company founding year", "founding year", "year founded", "founded"],
  companyRevenue: ["company annual revenue", "annual revenue", "revenue"],
  companyFunding: ["company total funding", "total funding", "funding"],
  accountId: ["company ai ark account id", "ai ark account id", "account id", "company account id"],
  seniority: ["seniority", "seniority level"],
  department: ["department", "function"],
  personLinkedIn: ["linkedin", "linkedin url", "person linkedin", "linkedin profile"],
  mobilePhone: ["mobile phone", "phone", "mobile", "phone number"],
};

export const REQUIRED_HEADERS: readonly LeadField[] = ["email"];

export function stripBom(value: string): string {
  return value.replace(/^\uFEFF/u, "");
}

/** Case/space/punctuation-insensitive header key. */
export function normalizeHeader(value: string): string {
  return normalizeWhitespace(
    stripBom(value)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim(),
  );
}

export type HeaderMapResult = {
  mapping: HeaderMapping;
  missing: LeadField[];
  unusedHeaders: string[];
};

/**
 * Map arbitrary CSV headers to the fields the pipeline understands.
 * Never relies on column order. Only `email` is required.
 */
export function mapHeaders(headers: readonly string[]): HeaderMapResult {
  const byNormalized = new Map<string, string>();
  for (const header of headers) {
    const key = normalizeHeader(header);
    if (!key) continue;
    if (!byNormalized.has(key)) byNormalized.set(key, header);
  }

  const mapping: HeaderMapping = {};
  const usedHeaders = new Set<string>();

  for (const field of LEAD_FIELDS) {
    for (const alias of HEADER_ALIASES[field]) {
      const header = byNormalized.get(normalizeHeader(alias));
      if (header !== undefined) {
        mapping[field] = header;
        usedHeaders.add(header);
        break;
      }
    }
  }

  const missing = REQUIRED_HEADERS.filter((field) => !mapping[field]);
  const unusedHeaders = headers.filter((header) => !usedHeaders.has(header));

  return { mapping, missing, unusedHeaders };
}

export function extractField(
  row: Readonly<Record<string, unknown>>,
  mapping: HeaderMapping,
  field: LeadField,
): string {
  const header = mapping[field];
  if (!header) return "";
  // Tolerate a caller that passes BOM-prefixed headers while the row keys
  // were already stripped (or vice versa).
  const value = row[header] ?? row[stripBom(header)];
  return value == null ? "" : String(value).trim();
}
