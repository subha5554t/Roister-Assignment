import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { chunk } from "@/lib/chunk";
import { leads, type NewLead } from "@/server/db/schema";
import type * as schema from "@/server/db/schema";

type Database = PostgresJsDatabase<typeof schema>;

/**
 * Insert lead rows in bounded batches. `onConflictDoNothing` on the
 * (campaign_id, row_index) unique key makes retried/duplicated import chunks
 * idempotent.
 *
 * Returns the number of rows actually inserted (not the number attempted).
 */
export async function bulkInsertLeads(
  db: Database,
  rows: NewLead[],
  batchSize = 500,
): Promise<number> {
  if (rows.length === 0) return 0;

  let inserted = 0;
  for (const batch of chunk(rows, batchSize)) {
    const result = await db
      .insert(leads)
      .values(batch)
      .onConflictDoNothing({ target: [leads.campaignId, leads.rowIndex] })
      .returning({ id: leads.id });
    inserted += result.length;
  }
  return inserted;
}
