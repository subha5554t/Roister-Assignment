import { and, eq, sql } from "drizzle-orm";
import { resolveCompanySize } from "@/core/company-size";
import { classifyBatch, type ClassificationUnit } from "@/server/llm/classify";
import { buildLLMClient } from "@/server/llm/client";
import { companyFitResults } from "@/server/db/schema";
import type { Database } from "@/server/repos/campaigns";

/**
 * Company-fit stage.
 *
 * Only *unique* companies are classified - a 30k-row file rarely has 30k
 * distinct employers, and the verdict is cached per company key so a resume
 * never repeats an LLM call for work that is already done.
 *
 * The item shape follows `docs/PROMPTS.md` §2.
 */

export type FitStageResult = {
  fit: number;
  no_fit: number;
  errors: number;
  scored: number;
  unique_total: number;
  /** Units still waiting for a verdict; the stage is done when this is 0. */
  remaining: number;
};

export type CompanyUnitRow = {
  companyKey: string;
  name: string | null;
  industry: string | null;
  tags: string | null;
  products: string | null;
  description: string | null;
  /** The raw "Company Size" column. */
  size: string | null;
  /** The raw "Company Employee Count" column. */
  employeeCountRaw: string | null;
  growth12m: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  type: string | null;
  revenue: string | null;
};

/**
 * Collect one representative row per company key, together with the segment
 * details the classifier needs.
 *
 * The canonical keys written at import time are preferred; the original
 * header spellings are the fallback so campaigns imported before the
 * canonical mapping existed still work.
 */
export async function collectCompanyUnits(
  db: Database,
  campaignId: string,
): Promise<CompanyUnitRow[]> {
  const rows = await db.execute(sql`
    SELECT DISTINCT ON (company_key)
      company_key AS "companyKey",
      coalesce(raw->>'companyName', raw->>'Company Name') AS "name",
      coalesce(raw->>'companyIndustry', raw->>'Company Industry') AS "industry",
      coalesce(raw->>'companyIndustryTags', raw->>'Company Industry Tags') AS "tags",
      coalesce(raw->>'companyProducts', raw->>'Company Product and Services') AS "products",
      coalesce(raw->>'companyDescription', raw->>'Company Description') AS "description",
      coalesce(raw->>'companySize', raw->>'Company Size') AS "size",
      coalesce(raw->>'companyEmployeeCount', raw->>'Company Employee Count') AS "employeeCountRaw",
      coalesce(raw->>'companyHeadcountGrowth', raw->>'Company Total headcount growth (12 months)') AS "growth12m",
      coalesce(raw->>'companyCountry', raw->>'Company Country') AS "country",
      coalesce(raw->>'companyState', raw->>'Company State') AS "state",
      coalesce(raw->>'companyCity', raw->>'Company City') AS "city",
      coalesce(raw->>'companyType', raw->>'Company Type') AS "type",
      coalesce(raw->>'companyRevenue', raw->>'Company Annual Revenue') AS "revenue"
    FROM leads
    WHERE campaign_id = ${campaignId}
      AND status = 'active'
      AND company_key IS NOT NULL
    ORDER BY company_key, row_index
  `);

  return rows as unknown as CompanyUnitRow[];
}

function toUnit(row: CompanyUnitRow): ClassificationUnit {
  const size = resolveCompanySize({
    companySize: row.size,
    companyEmployeeCount: row.employeeCountRaw,
  });

  return {
    id: row.companyKey,
    label: row.name ?? row.companyKey,
    context: {
      name: row.name,
      industry: row.industry,
      tags: row.tags,
      products: row.products,
      description: row.description,
      employee_range: size.employeeRange,
      employee_count: size.employeeCount,
      growth_12m: row.growth12m,
      country: row.country,
      state: row.state,
      city: row.city,
      type: row.type,
      revenue: row.revenue,
    },
  };
}

/**
 * Abort the provider calls when the tick budget is spent.
 *
 * The signal is what keeps a slow provider from pushing the tick past the
 * serverless function timeout: the in-flight request is cancelled and the
 * remaining units are picked up by the next tick.
 */
export function budgetSignal(deadlineAt?: number): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  if (deadlineAt === undefined) {
    return { signal: controller.signal, dispose: () => controller.abort() };
  }

  const remaining = Math.max(0, deadlineAt - Date.now());
  const timer = setTimeout(() => controller.abort(), remaining);
  timer.unref?.();

  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

/**
 * Run the company-fit classification and persist the verdicts.
 *
 * `alreadyScored` are keys that already have a verdict for this prompt
 * version; they are skipped so a resumed tick does not repeat LLM calls.
 *
 * `deadlineAt` bounds the work: when the tick budget is nearly spent the
 * remaining units are left for the next tick, which resumes from the cache.
 */
export async function runCompanyFitStage(
  db: Database,
  campaignId: string,
  promptVersion: number,
  instruction: string,
  batchSize: number,
  concurrency: number,
  deadlineAt?: number,
): Promise<FitStageResult> {
  const units = await collectCompanyUnits(db, campaignId);
  const client = buildLLMClient();
  const budget = budgetSignal(deadlineAt);

  const existing = await db
    .select({ companyKey: companyFitResults.companyKey })
    .from(companyFitResults)
    .where(
      and(
        eq(companyFitResults.campaignId, campaignId),
        eq(companyFitResults.promptVersion, promptVersion),
      ),
    );

  const alreadyScored = new Set(existing.map((row) => row.companyKey));
  const pending = units.filter((unit) => !alreadyScored.has(unit.companyKey));

  // Batch the pending units and run the batches with a bounded pool.
  const batches: CompanyUnitRow[][] = [];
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
        kind: "company",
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
            companyKey: result.id,
            verdict: "error" as const,
            reason: result.error.slice(0, 500),
            attempts: 1,
          };
        }
        return {
          campaignId,
          promptVersion,
          companyKey: result.id,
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
            .insert(companyFitResults)
            .values(row)
            .onConflictDoUpdate({
              target: [
                companyFitResults.campaignId,
                companyFitResults.promptVersion,
                companyFitResults.companyKey,
              ],
              set: { verdict: row.verdict, reason: row.reason },
            });
        }
      }
    }
  });

  await Promise.all(runners);
  budget.dispose();

  // Propagate the verdicts onto the leads.
  await db.execute(sql`
    UPDATE leads l
    SET company_fit = r.verdict,
        company_fit_reason = r.reason,
        updated_at = now()
    FROM company_fit_results r
    WHERE r.campaign_id = ${campaignId}
      AND r.prompt_version = ${promptVersion}
      AND r.company_key = l.company_key
      AND l.campaign_id = ${campaignId}
      AND l.status = 'active'
  `);

  const counts = await db
    .select({
      fit: sql<number>`count(*) FILTER (WHERE verdict = 'fit')::int`,
      noFit: sql<number>`count(*) FILTER (WHERE verdict = 'no_fit')::int`,
      errors: sql<number>`count(*) FILTER (WHERE verdict = 'error')::int`,
    })
    .from(companyFitResults)
    .where(
      and(
        eq(companyFitResults.campaignId, campaignId),
        eq(companyFitResults.promptVersion, promptVersion),
      ),
    );

  // Only the companies of the current lead set count. The cache can hold keys
  // that are no longer in the campaign (a re-run with another prompt version
  // leaves the old rows behind), and counting them would hide a pending unit
  // and break the `companies_scored <= unique_companies` invariant.
  const coveredRows = await db.execute(sql`
    SELECT count(DISTINCT r.company_key)::int AS "covered"
    FROM company_fit_results r
    WHERE r.campaign_id = ${campaignId}
      AND r.prompt_version = ${promptVersion}
      AND EXISTS (
        SELECT 1 FROM leads l
        WHERE l.campaign_id = ${campaignId}
          AND l.status = 'active'
          AND l.company_key IS NOT NULL
          AND l.company_key = r.company_key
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
