import { extractField, LEAD_FIELDS, stripBom, type HeaderMapping } from "./csv-columns";

export type ExtractedLeadFields = {
  firstNameRaw: string;
  lastNameRaw: string;
  fullNameRaw: string;
  titleRaw: string;
  emailRaw: string;
  organizationRaw: string;
  companyNameRaw: string;
  companyNameForEmailsRaw: string;
  companyWebsiteRaw: string;
  companyIndustryRaw: string;
  companyIndustryTagsRaw: string;
  companyDescriptionRaw: string;
  companyProductsRaw: string;
  companyEmployeeCountRaw: string;
  companyHeadcountGrowthRaw: string;
  companySizeRaw: string;
  companyCountryRaw: string;
  companyStateRaw: string;
  companyCityRaw: string;
  companyTypeRaw: string;
  companyFoundedRaw: string;
  companyRevenueRaw: string;
  companyFundingRaw: string;
  accountIdRaw: string;
  seniorityRaw: string;
  departmentRaw: string;
  personLinkedInRaw: string;
  mobilePhoneRaw: string;
};

export function extractLeadFields(
  row: Readonly<Record<string, unknown>>,
  mapping: HeaderMapping,
): ExtractedLeadFields {
  const value = (field: Parameters<typeof extractField>[2]) => extractField(row, mapping, field);

  const organization = value("organization");
  const companyName = value("companyName");
  const companyNameForEmails = value("companyNameForEmails");

  return {
    firstNameRaw: value("firstName"),
    lastNameRaw: value("lastName"),
    fullNameRaw: value("fullName"),
    titleRaw: value("title"),
    emailRaw: value("email"),
    organizationRaw: organization,
    companyNameRaw: companyName || organization || companyNameForEmails,
    companyNameForEmailsRaw: companyNameForEmails,
    companyWebsiteRaw: value("companyWebsite"),
    companyIndustryRaw: value("companyIndustry"),
    companyIndustryTagsRaw: value("companyIndustryTags"),
    companyDescriptionRaw: value("companyDescription"),
    companyProductsRaw: value("companyProducts"),
    companyEmployeeCountRaw: value("companyEmployeeCount"),
    companyHeadcountGrowthRaw: value("companyHeadcountGrowth"),
    companySizeRaw: value("companySize"),
    companyCountryRaw: value("companyCountry"),
    companyStateRaw: value("companyState"),
    companyCityRaw: value("companyCity"),
    companyTypeRaw: value("companyType"),
    companyFoundedRaw: value("companyFounded"),
    companyRevenueRaw: value("companyRevenue"),
    companyFundingRaw: value("companyFunding"),
    accountIdRaw: value("accountId"),
    seniorityRaw: value("seniority"),
    departmentRaw: value("department"),
    personLinkedInRaw: value("personLinkedIn"),
    mobilePhoneRaw: value("mobilePhone"),
  };
}

/**
 * Build the JSONB payload stored on a lead.
 *
 * The original row is kept verbatim (so nothing is lost and an auditor can
 * see exactly what was uploaded) and every mapped field is *also* stored
 * under its canonical name. The canonical names let the pipeline read a
 * field without knowing how the source CSV spelled its header - "Company
 * Employee Count", "Employees" and "Headcount" all become
 * `companyEmployeeCount`.
 */
export function buildCanonicalRow(
  row: Readonly<Record<string, unknown>>,
  mapping: HeaderMapping,
): Record<string, string | null | undefined> {
  const canonical: Record<string, string | null | undefined> = {};

  for (const [key, value] of Object.entries(row)) {
    canonical[key] = value == null ? value : String(value);
  }

  for (const field of LEAD_FIELDS) {
    // An original header always wins, so a file that already uses a
    // canonical-looking name is never overwritten.
    if (Object.prototype.hasOwnProperty.call(canonical, field)) continue;

    const header = mapping[field];
    if (!header) continue;

    const value = row[header] ?? row[stripBom(header)];
    canonical[field] = value == null ? "" : String(value).trim();
  }

  return canonical;
}
