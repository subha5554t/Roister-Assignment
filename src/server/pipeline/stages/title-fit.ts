import { and, eq, sql } from "drizzle-orm";
import { classifyBatch, type ClassificationUnit } from "@/server/llm/classify";
import { buildLLMClient } from "@/server/llm/client";
import { titleFitResults } from "@/server/db/schema";
import type { Database } from "@/server/repos/campaigns";
import { budgetSignal } from "./company-fit";
import type { FitStageResult } from "./company-fit";

/**
 * Title-fit stage.
 *
 * Only leads whose company already passed are considered, exactly as the
 * assignment requires. Titles are unique keys, so a title shared by many
 * leads is classified once.
 *
 * The item shape follows `docs/PROMPTS.md` §2.
 */

export type TitleUnitRow = {
  titleKey: string;
  title: string | null;
  seniority: string | null;
  department: string | null;
  companyIndustry: string | null;
};

export async function collectTitleUnits(db: Database, campaignId: string): Promise<TitleUnitRow[]> {
  const rows = await db.execute(sql`
    SELECT DISTINCT ON (title_key)
      title_key AS "titleKey",
      coalesce(title_raw, raw->>'title', raw->>'Title') AS "title",
      coalesce(raw->>'seniority', raw->>'Seniority') AS "seniority",
      coalesce(raw->>'department', raw->>'Department') AS "department",
      coalesce(raw->>'companyIndustry', raw->>'Company Industry') AS "companyIndustry"
    FROM leads
    WHERE campaign_id = ${campaignId}
      AND status = 'active'
      AND company_fit = 'fit'
      AND title_key IS NOT NULL
    ORDER BY title_key, row_index
  `);

  return rows as unknown as TitleUnitRow[];
}

function toUnit(row: TitleUnitRow): ClassificationUnit {
  return {
    id: row.titleKey,
    label: row.title ?? row.titleKey,
    context: {
      title: row.title,
      seniority: row.seniority,
      department: row.department,
      company_industry: row.companyIndustry,
    },
  };
}

export async function runTitleFitStage(
  db: Database,
  campaignId: string,
  promptVersion: number,
  instruction: string,
  batchSize: number,
  concurrency: number,
  deadlineAt?: number,
): Promise<FitStageResult> {
  const units = await collectTitleUnits(db, campaignId);
  const client = buildLLMClient();
  const budget = budgetSignal(deadlineAt);

  const existing = await db
    .select({ titleKey: titleFitResults.titleKey })
    .from(titleFitResults)
    .where(
      and(
        eq(titleFitResults.campaignId, campaignId),
        eq(titleFitResults.promptVersion, promptVersion),
      ),
    );

  const alreadyScored = new Set(existing.map((row) => row.titleKey));
  const pending = units.filter((unit) => !alreadyScored.has(unit.titleKey));

  const batches: TitleUnitRow[][] = [];
  for (let index = 0; index < pending.length; index += batchSize) {
    batches.push(pending.slice(index, index + batchSize));
  }

  let nextBatch = 0;
  const runnerCount = Math.max(1, Math.min(concurrency, batches.length));

  const runners = Array.from({ length: runnerCount }, async () => {
    while (nextBatch < batches.length) {
      // Stop before starting a batch the tick has no time for.
      if (deadlineAt !== undefined && Date.now() >= deadlineAt) return;

      const batch = batches[nextBatch]!;
      nextBatch += 1;

      const results = await classifyBatch({
        instruction,
        kind: "title",
        units: batch.map(toUnit),
        client,
        concurrency,
        signal: budget.signal,
      });

      const rows = results.map((result) => {
        if ("error" in result) {
          return {
            campaignId,
            promptVersion,
            titleKey: result.id,
            verdict: "error" as const,
            reason: result.error.slice(0, 500),
            attempts: 1,
          };
        }
        return {
          campaignId,
          promptVersion,
          titleKey: result.id,
          verdict: result.verdict,
          reason: result.reason?.slice(0, 500) ?? null,
          attempts: 1,
        };
      });

      if (rows.length > 0) {
        // One statement per verdict: the conflict target includes the key, so
        // a batch can never overwrite a neighbour's row.
        for (const row of rows) {
          await db
            .insert(titleFitResults)
            .values(row)
            .onConflictDoUpdate({
              target: [
                titleFitResults.campaignId,
                titleFitResults.promptVersion,
                titleFitResults.titleKey,
              ],
              set: { verdict: row.verdict, reason: row.reason },
            });
        }
      }
    }
  });

  await Promise.all(runners);
  budget.dispose();

  // Propagate onto the leads that passed company fit.
  await db.execute(sql`
    UPDATE leads l
    SET title_fit = r.verdict,
        title_fit_reason = r.reason,
        updated_at = now()
    FROM title_fit_results r
    WHERE r.campaign_id = ${campaignId}
      AND r.prompt_version = ${promptVersion}
      AND r.title_key = l.title_key
      AND l.campaign_id = ${campaignId}
      AND l.status = 'active'
      AND l.company_fit = 'fit'
  `);

  const counts = await db
    .select({
      fit: sql<number>`count(*) FILTER (WHERE verdict = 'fit')::int`,
      noFit: sql<number>`count(*) FILTER (WHERE verdict = 'no_fit')::int`,
      errors: sql<number>`count(*) FILTER (WHERE verdict = 'error')::int`,
    })
    .from(titleFitResults)
    .where(
      and(
        eq(titleFitResults.campaignId, campaignId),
        eq(titleFitResults.promptVersion, promptVersion),
      ),
    );

  // Only the titles of the current company-fit leads count. The cache can
  // hold titles that are no longer in scope (a company re-run keeps the title
  // prompt version but changes which leads reach the title stage), and
  // counting them would hide a pending unit.
  const coveredRows = await db.execute(sql`
    SELECT count(DISTINCT r.title_key)::int AS "covered"
    FROM title_fit_results r
    WHERE r.campaign_id = ${campaignId}
      AND r.prompt_version = ${promptVersion}
      AND EXISTS (
        SELECT 1 FROM leads l
        WHERE l.campaign_id = ${campaignId}
          AND l.status = 'active'
          AND l.company_fit = 'fit'
          AND l.title_key IS NOT NULL
          AND l.title_key = r.title_key
      )
  `);
  const covered = Number(
    (coveredRows as unknown as { covered?: number }[])[0]?.covered ?? 0,
  );

  const row = counts[0];
  return {
    fit: Number(row?.fit ?? 0),
    no_fit: Number(row?.noFit ?? 0),
    errors: Number(row?.errors ?? 0),
    scored: covered,
    unique_total: units.length,
    remaining: Math.max(0, units.length - covered),
  };
}
