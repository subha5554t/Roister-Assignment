import type { HeaderMapping } from "@/core/csv-columns";
import { preprocessRows, type CsvRow } from "@/core/preprocess";
import type { NewLead } from "@/server/db/schema";

export type BuildLeadRowsInput = {
  campaignId: string;
  startRow: number;
  rows: readonly CsvRow[];
  mapping: HeaderMapping;
};

/**
 * Map raw CSV rows to lead inserts. `preprocessRows` is called per row on
 * purpose: cross-row duplicate detection belongs to the cleaning stage (P6),
 * where the whole campaign is visible. Import keeps every row active so the
 * cleaning stage can apply the spec order and report exact counts.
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
      raw: row,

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

      status: "active",
      dropReason: null,
    };
  });
}
