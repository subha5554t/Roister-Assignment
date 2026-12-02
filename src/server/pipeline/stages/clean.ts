import { asc, eq, sql } from "drizzle-orm";
import { cleanCompanyName } from "@/core/company-name";
import { isBlankEmail, isMalformedEmail, normalizeEmail } from "@/core/email";
import { cleanFirstName, cleanLastName } from "@/core/names";
import { leads } from "@/server/db/schema";
import type { Database } from "@/server/repos/campaigns";

/**
 * Cleaning stage.
 *
 * The spec order is strict: blank -> malformed -> duplicate. The first
 * occurrence of a duplicate email in file order wins.
 *
 * Blank and malformed are decided with the same pure functions the importer
 * uses (`src/core/email.ts`), so the database and the unit-tested core can
 * never disagree. The duplicate pass is set-based SQL: a window function over
 * the whole campaign keeps it fast on a 30k-row file.
 */

/** Rows per statement; keeps the parameter count well below the Postgres limit. */
const BATCH_SIZE = 500;

export type CleanStageResult = {
  imported: number;
  blank_email: number;
  malformed_email: number;
  duplicate_email: number;
  after_cleaning: number;
  unique_companies: number;
  unique_titles: number;
};

/**
 * Recompute the cleaning decisions and the cleaned name columns for every
 * lead in the campaign.
 *
 * The pass is idempotent: running it twice produces the same state, so a
 * resumed or repeated tick is safe.
 */
export async function runCleanStage(db: Database, campaignId: string): Promise<CleanStageResult> {
  // 1. Read what the rules need. One narrow SELECT keeps the memory flat.
  const rows = await db
    .select({
      id: leads.id,
      rowIndex: leads.rowIndex,
      emailNorm: leads.emailNorm,
      firstNameRaw: leads.firstNameRaw,
      lastNameRaw: leads.lastNameRaw,
      companyNameRaw: leads.companyNameRaw,
    })
    .from(leads)
    .where(eq(leads.campaignId, campaignId))
    .orderBy(asc(leads.rowIndex));

  // 2. Decide blank / malformed with the shared pure rules.
  const decisions = rows.map((row) => {
    const email = normalizeEmail(row.emailNorm);
    const blank = isBlankEmail(email);
    const malformed = !blank && isMalformedEmail(email);

    return {
      id: row.id,
      blank,
      malformed,
      firstNameClean: cleanFirstName(row.firstNameRaw) || null,
      lastNameClean: cleanLastName(row.lastNameRaw) || null,
      companyNameClean: cleanCompanyName(row.companyNameRaw) || null,
    };
  });

  // 3. Persist the decisions and the cleaned names.
  for (let index = 0; index < decisions.length; index += BATCH_SIZE) {
    const batch = decisions.slice(index, index + BATCH_SIZE);
    if (batch.length === 0) continue;

    const values = sql.join(
      batch.map(
        (row) => sql`(${row.id}::bigint, ${row.blank}::boolean, ${row.malformed}::boolean, ${row.firstNameClean}::text, ${row.lastNameClean}::text, ${row.companyNameClean}::text)`,
      ),
      sql`, `,
    );

    await db.execute(sql`
      UPDATE leads AS l
      SET status = CASE
            WHEN v.blank THEN 'dropped'::lead_status
            WHEN v.malformed THEN 'dropped'::lead_status
            ELSE l.status
          END,
          drop_reason = CASE
            WHEN v.blank THEN 'blank_email'::drop_reason
            WHEN v.malformed THEN 'malformed_email'::drop_reason
            ELSE l.drop_reason
          END,
          drop_detail = CASE
            WHEN v.blank THEN 'Email is blank'
            WHEN v.malformed THEN 'Email is malformed'
            ELSE l.drop_detail
          END,
          first_name_clean = v.first_name_clean,
          last_name_clean = v.last_name_clean,
          company_name_clean = v.company_name_clean,
          updated_at = now()
      FROM (VALUES ${values}) AS v(
        id, blank, malformed, first_name_clean, last_name_clean, company_name_clean
      )
      WHERE l.id = v.id
    `);
  }

  // 4. Duplicates: keep the first row (by row_index) for each normalized
  //    email; every later row is dropped. Only valid emails are considered,
  //    so the spec order (blank, malformed, duplicate) is respected.
  await db.execute(sql`
    UPDATE leads l
    SET status = 'dropped',
        drop_reason = 'duplicate_email',
        drop_detail = 'Duplicate email: ' || l.email_norm,
        updated_at = now()
    FROM (
      SELECT id,
             row_number() OVER (PARTITION BY email_norm ORDER BY row_index) AS rn
      FROM leads
      WHERE campaign_id = ${campaignId}
        AND status = 'active'
        AND coalesce(trim(email_norm), '') <> ''
    ) d
    WHERE l.id = d.id
      AND d.rn > 1
  `);

  // 5. Counts for the report.
  const summary = await db
    .select({
      imported: sql<number>`count(*)::int`,
      blank: sql<number>`count(*) FILTER (WHERE drop_reason = 'blank_email')::int`,
      malformed: sql<number>`count(*) FILTER (WHERE drop_reason = 'malformed_email')::int`,
      duplicate: sql<number>`count(*) FILTER (WHERE drop_reason = 'duplicate_email')::int`,
      kept: sql<number>`count(*) FILTER (WHERE status = 'active')::int`,
      uniqueCompanies: sql<number>`count(DISTINCT company_key) FILTER (WHERE status = 'active')::int`,
      uniqueTitles: sql<number>`count(DISTINCT title_key) FILTER (WHERE status = 'active')::int`,
    })
    .from(leads)
    .where(eq(leads.campaignId, campaignId));

  const row = summary[0];
  return {
    imported: Number(row?.imported ?? 0),
    blank_email: Number(row?.blank ?? 0),
    malformed_email: Number(row?.malformed ?? 0),
    duplicate_email: Number(row?.duplicate ?? 0),
    after_cleaning: Number(row?.kept ?? 0),
    unique_companies: Number(row?.uniqueCompanies ?? 0),
    unique_titles: Number(row?.uniqueTitles ?? 0),
  };
}

/** Re-exported so callers can normalise an email the same way the SQL does. */
export function normalizeForDedupe(raw: string | null | undefined): string {
  return normalizeEmail(raw);
}
