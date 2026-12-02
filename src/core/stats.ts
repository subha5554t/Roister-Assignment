import type { PreprocessResult } from "./preprocess";

export type PipelineStats = {
  imported: number;
  blank_email: number;
  malformed_email: number;
  duplicate_email: number;
  after_cleaning: number;
  company_fit: number;
  company_no_fit: number;
  company_errors: number;
  title_fit: number;
  title_no_fit: number;
  title_errors: number;
  personal_email: number;
  domain_mismatch: number;
  qualified: number;
  unique_companies: number;
  unique_titles: number;
  companies_scored: number;
  titles_scored: number;
};

export type StatsStage = "preprocess" | "company_fit" | "title_fit" | "final";

export function emptyPipelineStats(): PipelineStats {
  return {
    imported: 0,
    blank_email: 0,
    malformed_email: 0,
    duplicate_email: 0,
    after_cleaning: 0,
    company_fit: 0,
    company_no_fit: 0,
    company_errors: 0,
    title_fit: 0,
    title_no_fit: 0,
    title_errors: 0,
    personal_email: 0,
    domain_mismatch: 0,
    qualified: 0,
    unique_companies: 0,
    unique_titles: 0,
    companies_scored: 0,
    titles_scored: 0,
  };
}

export function buildPreprocessStats(result: PreprocessResult): PipelineStats {
  const active = result.leads.filter((lead) => lead.status === "active");

  return {
    ...emptyPipelineStats(),
    imported: result.total,
    blank_email: result.blank,
    malformed_email: result.malformed,
    duplicate_email: result.duplicate,
    after_cleaning: result.kept,
    unique_companies: new Set(active.map((lead) => lead.companyKey)).size,
    unique_titles: new Set(active.map((lead) => lead.titleKey)).size,
  };
}

function numberOrZero(value: number | undefined): number {
  return value ?? 0;
}

/**
 * The report counts must add up exactly. Stages are checked cumulatively:
 * - preprocess: imported = blank + malformed + duplicate + after cleaning
 * - company_fit: after cleaning = company fit + no-fit + errors
 * - title_fit: company fit = title fit + no-fit + errors
 * - final: title fit = personal + domain mismatch + qualified
 */
export function checkStatsInvariants(
  stats: Partial<PipelineStats>,
  stage: StatsStage = "final",
): string[] {
  const violations: string[] = [];

  const keys: (keyof PipelineStats)[] = [
    "imported",
    "blank_email",
    "malformed_email",
    "duplicate_email",
    "after_cleaning",
    "company_fit",
    "company_no_fit",
    "company_errors",
    "title_fit",
    "title_no_fit",
    "title_errors",
    "personal_email",
    "domain_mismatch",
    "qualified",
    "unique_companies",
    "unique_titles",
    "companies_scored",
    "titles_scored",
  ];

  for (const key of keys) {
    const value = stats[key];
    if (value === undefined) continue;
    if (!Number.isInteger(value) || value < 0) {
      violations.push(`${key} must be a non-negative integer (got ${value})`);
    }
  }

  const imported = numberOrZero(stats.imported);
  const blank = numberOrZero(stats.blank_email);
  const malformed = numberOrZero(stats.malformed_email);
  const duplicate = numberOrZero(stats.duplicate_email);
  const afterCleaning = numberOrZero(stats.after_cleaning);

  if (imported !== blank + malformed + duplicate + afterCleaning) {
    violations.push(
      `imported (${imported}) != blank_email + malformed_email + duplicate_email + after_cleaning (${blank + malformed + duplicate + afterCleaning})`,
    );
  }

  const companyFit = numberOrZero(stats.company_fit);
  const companyNoFit = numberOrZero(stats.company_no_fit);
  const companyErrors = numberOrZero(stats.company_errors);

  if (
    stage !== "preprocess" &&
    afterCleaning !== companyFit + companyNoFit + companyErrors
  ) {
    violations.push(
      `after_cleaning (${afterCleaning}) != company_fit + company_no_fit + company_errors (${companyFit + companyNoFit + companyErrors})`,
    );
  }

  const titleFit = numberOrZero(stats.title_fit);
  const titleNoFit = numberOrZero(stats.title_no_fit);
  const titleErrors = numberOrZero(stats.title_errors);

  if (stage === "title_fit" || stage === "final") {
    if (companyFit !== titleFit + titleNoFit + titleErrors) {
      violations.push(
        `company_fit (${companyFit}) != title_fit + title_no_fit + title_errors (${titleFit + titleNoFit + titleErrors})`,
      );
    }
  }

  const personal = numberOrZero(stats.personal_email);
  const domainMismatch = numberOrZero(stats.domain_mismatch);
  const qualified = numberOrZero(stats.qualified);

  if (stage === "final" && titleFit !== personal + domainMismatch + qualified) {
    violations.push(
      `title_fit (${titleFit}) != personal_email + domain_mismatch + qualified (${personal + domainMismatch + qualified})`,
    );
  }

  const uniqueCompanies = numberOrZero(stats.unique_companies);
  const uniqueTitles = numberOrZero(stats.unique_titles);
  const companiesScored = numberOrZero(stats.companies_scored);
  const titlesScored = numberOrZero(stats.titles_scored);

  if (companiesScored > uniqueCompanies) {
    violations.push(
      `companies_scored (${companiesScored}) cannot exceed unique_companies (${uniqueCompanies})`,
    );
  }
  if (titlesScored > uniqueTitles) {
    violations.push(
      `titles_scored (${titlesScored}) cannot exceed unique_titles (${uniqueTitles})`,
    );
  }

  return violations;
}

export function assertStatsInvariants(
  stats: Partial<PipelineStats>,
  stage: StatsStage = "final",
): void {
  const violations = checkStatsInvariants(stats, stage);
  if (violations.length > 0) {
    throw new Error(`Invalid pipeline stats: ${violations.join("; ")}`);
  }
}
