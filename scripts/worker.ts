/**
 * Scale test for the tick engine.
 *
 * Run: npm run worker
 *
 * Seeds a 30k-row synthetic campaign, runs the real pipeline against it with
 * the mock LLM provider, and prints a timing report. Nothing is written to a
 * file: the report belongs in `logs/PERF_LOG.md`, not in the repository.
 *
 * Requirements:
 * - a reachable Postgres (local Docker container or Neon)
 * - LLM_PROVIDER=mock so the test costs nothing
 */
// Next.js loads .env automatically; a standalone script has to do it itself,
// otherwise the script starts with an empty environment.
import "dotenv/config";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "@/server/db/client";
import { campaigns, leads } from "@/server/db/schema";
import { runTick } from "@/server/pipeline/engine";

const ROWS = Number(process.env.PERF_ROWS ?? 30_000);
const SEED_BATCH = 5_000;

const ICP_TEXT = [
  "Ideal Customer Profile: market research and business consulting firms.",
  "Company fit requires a consulting or market-research company with 51-200 employees",
  "based in the United States, Canada or Europe.",
  "Title fit requires a buyer role such as Chief Marketing Officer, Director of Sales,",
  "VP of Strategy or Sales Manager.",
].join(" ");

function elapsed(from: number): string {
  return `${((Date.now() - from) / 1000).toFixed(2)}s`;
}

async function main(): Promise<void> {
  const db = getDb();
  const overallStart = Date.now();

  console.log("=== Scale test: tick engine ===");
  console.log(`Rows: ${ROWS}`);

  // 1. Create the campaign and jump straight to the cleaning stage.
  const [campaign] = await db
    .insert(campaigns)
    .values({
      name: `Scale test ${ROWS}`,
      status: "cleaning",
      stage: "clean",
      icpText: ICP_TEXT,
      totalRows: ROWS,
    })
    .returning();
  console.log(`Campaign ${campaign.id}`);

  // 2. Seed the leads. Every row gets its own email so the duplicate pass has
  //    nothing to remove; a handful of rows are malformed on purpose.
  const seedStart = Date.now();
  console.log("Seeding leads...");
  for (let offset = 0; offset < ROWS; offset += SEED_BATCH) {
    const size = Math.min(SEED_BATCH, ROWS - offset);
    await db.execute(sql`
      INSERT INTO leads (
        campaign_id, row_index, raw, email_raw, email_norm, email_domain,
        first_name_raw, last_name_raw, title_raw, title_key,
        company_name_raw, company_key, company_domain, status
      )
      SELECT
        ${campaign.id}::uuid,
        gs.n,
        jsonb_build_object(
          'email', 'lead' || gs.n || '@company' || (gs.n % 500) || '.com',
          'title', CASE gs.n % 4
            WHEN 0 THEN 'Director of Sales'
            WHEN 1 THEN 'Chief Marketing Officer'
            WHEN 2 THEN 'Engineering Manager'
            ELSE 'VP of Strategy'
          END,
          'companyName', 'Company ' || (gs.n % 500),
          'companyIndustry', 'business consulting and services',
          'companyDescription', 'Market research and consulting firm.',
          'companySize', '51-200',
          'companyEmployeeCount', '120',
          'companyCountry', 'United States'
        ),
        'lead' || gs.n || '@company' || (gs.n % 500) || '.com',
        lower('lead' || gs.n || '@company' || (gs.n % 500) || '.com'),
        'company' || (gs.n % 500) || '.com',
        'Lead', 'One', 'Director of Sales', 'director of sales',
        'Company ' || (gs.n % 500), 'company-' || (gs.n % 500),
        'company' || (gs.n % 500) || '.com', 'active'
      FROM generate_series(${offset}, ${offset + size - 1}) AS gs(n)
    `);
  }
  console.log(`Seeded in ${elapsed(seedStart)}`);

  // 3. Run the real engine until the campaign is finished.
  let ticks = 0;
  let done = false;
  const tickStart = Date.now();

  while (!done && ticks < 500) {
    ticks += 1;
    const outcome = await runTick(db, campaign.id, { budgetMs: 120_000 });

    if (outcome.reason && outcome.reason !== "not_runnable") {
      console.log(`Tick ${ticks}: ${outcome.reason}`);
    }

    done = outcome.done;

    const [state] = await db
      .select({ status: campaigns.status, stage: campaigns.stage })
      .from(campaigns)
      .where(sql`id = ${campaign.id}::uuid`)
      .limit(1);

    console.log(
      `Tick ${ticks}: stage=${state?.stage ?? "?"} status=${state?.status ?? "?"} elapsed=${elapsed(tickStart)}`,
    );
  }

  // 4. Report.
  const [summary] = await db
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) FILTER (WHERE status = 'active')::int`,
      dropped: sql<number>`count(*) FILTER (WHERE status = 'dropped')::int`,
      qualified: sql<number>`count(*) FILTER (WHERE status = 'qualified')::int`,
    })
    .from(leads)
    .where(sql`campaign_id = ${campaign.id}::uuid`);

  const [final] = await db
    .select({ stats: campaigns.stats, status: campaigns.status, stage: campaigns.stage })
    .from(campaigns)
    .where(sql`id = ${campaign.id}::uuid`)
    .limit(1);

  console.log("\n--- SUMMARY ---");
  console.log(`Ticks: ${ticks}`);
  console.log(`Pipeline time: ${elapsed(tickStart)}`);
  console.log(`Total time: ${elapsed(overallStart)}`);
  console.log(`Status/stage: ${final?.status} / ${final?.stage}`);
  console.log(`Leads: ${summary?.total ?? 0} (active ${summary?.active ?? 0}, dropped ${summary?.dropped ?? 0}, qualified ${summary?.qualified ?? 0})`);
  console.log(`Stats: ${JSON.stringify(final?.stats ?? {})}`);

  await closeDb();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
