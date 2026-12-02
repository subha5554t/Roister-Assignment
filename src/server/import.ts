import type { HeaderMapping } from "@/core/csv-columns";
import { buildCanonicalRow } from "@/core/lead-fields";
import { preprocessRows, type CsvRow } from "@/core/preprocess";
import type { NewLead } from "@/server/db/schema";

export type BuildLeadRowsInput = {
  campaignId: string;
  startRow: number;
  rows: readonly CsvRow[];
  mapping: HeaderMapping;
};

/**
 * Map raw CSV rows to lead inserts.
 *
 * `preprocessRows` is called per row on purpose: cross-row duplicate
 * detection belongs to the cleaning stage (P6), where the whole campaign is
 * visible. The per-row decisions that *are* row-local (blank email, malformed
 * email) and the cleaned names are stored right away, so the database always
 * holds the same values the pure core produced.
 */
export function buildLeadRows({
  campaignId,
  startRow,
  rows,
  mapping,
}: BuildLeadRowsInput): NewLead[] {
  return rows.map((row, offset) => {
    const lead = preprocessRows([row], mapping, { startRow: startRow + offset }).leads[0];
    if (!lead) throw new Error("preprocessRows returned no lead for a row");

    return {
      campaignId,
      rowIndex: startRow + offset,
      raw: buildCanonicalRow(row, mapping),

      emailRaw: lead.emailRaw || null,
      emailNorm: lead.emailNorm || null,
      emailDomain: lead.emailDomain,
      emailLabel: lead.emailLabel,

      firstNameRaw: lead.fields.firstNameRaw || null,
      lastNameRaw: lead.fields.lastNameRaw || null,
      titleRaw: lead.fields.titleRaw || null,
      titleKey: lead.titleKey || null,

      companyNameRaw: lead.fields.companyNameRaw || null,
      companyKey: lead.companyKey || null,
      companyDomain: lead.companyDomain,
      companyLabel: lead.companyLabel,

      firstNameClean: lead.firstNameClean || null,
      lastNameClean: lead.lastNameClean || null,
      companyNameClean: lead.companyNameClean || null,

      status: lead.status,
      dropReason: lead.dropReason,
    };
  });
}
