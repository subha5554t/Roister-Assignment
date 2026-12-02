import { extractField, type HeaderMapping } from "./csv-columns";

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
  companyEmployeeCountRaw: string;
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
    companyEmployeeCountRaw: value("companyEmployeeCount"),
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
