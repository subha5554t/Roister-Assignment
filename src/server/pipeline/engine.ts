import { and, desc, eq, sql } from "drizzle-orm";
import { getEnv } from "@/lib/env";
import { assertStatsInvariants, emptyPipelineStats, type PipelineStats } from "@/core/stats";
import { campaigns, jobEvents, leads, prompts, type Campaign } from "@/server/db/schema";
import { getPipelineSettings } from "@/server/repos/settings";
import type { Database } from "@/server/repos/campaigns";
import { acquireLease, releaseLease, renewLease } from "./lease";
import { runCleanStage } from "./stages/clean";
import { runPromptStage } from "./stages/prompts";
import { runCompanyFitStage } from "./stages/company-fit";
import { runTitleFitStage } from "./stages/title-fit";
import { runFinalizeStage } from "./stages/finalize";

/**
 * The tick engine.
 *
 * A tick takes the lease for a campaign, runs a bounded slice of the current
 * pipeline stage, and advances the campaign when the stage is finished.
 * Everything is resumable: each stage persists its work before the tick
 * returns, so a crash between ticks loses at most one batch and the next
 * tick continues where it left off.
 *
 * Stage order (`pipeline_stage` enum):
 *   import -> clean -> company_fit -> title_fit -> finalize -> done
 *
 * Prompt generation is the tail of *clean* per the master plan, so it runs
 * inside the first company-fit tick when no prompt exists yet.
 */

export type TickOutcome = {
  ran: boolean;
  stage: string | null;
  status: string | null;
  stats: PipelineStats;
  done: boolean;
  reason?: string;
};

export type TickOptions = {
  /** Identifies the lease owner. Defaults to a per-process id. */
  owner?: string;
  /** Maximum milliseconds this tick may run. */
  budgetMs?: number;
};

const DEFAULT_OWNER = `tick-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

/** Statuses that still need work. A tick on any other status is a no-op. */
const RUNNABLE_STATUSES: ReadonlySet<string> = new Set([
  "cleaning",
  "prompting",
  "company_fit",
  "title_fit",
  "finalizing",
]);

async function logEvent(
  db: Database,
  campaignId: string,
  stage: string | null,
  message: string,
  level: "info" | "warn" | "error" = "info",
  meta: Record<string, unknown> = {},
): Promise<void> {
  await db.insert(jobEvents).values({
    campaignId,
    level,
    stage: stage as never,
    message,
    meta,
  });
}

/** Read the current stats snapshot, defaulting to an empty one. */
async function readStats(db: Database, campaignId: string): Promise<PipelineStats> {
  const rows = await db
    .select({ stats: campaigns.stats })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);

  const stored = rows[0]?.stats ?? {};
  return { ...emptyPipelineStats(), ...stored };
}

/**
 * The prompt a campaign is currently scored with.
 *
 * A campaign snapshots the prompt version it uses (`company_prompt_version` /
 * `title_prompt_version`), so editing or regenerating a prompt does not
 * silently change the verdicts of a campaign that is already running - the new
 * version only takes effect when the campaign is re-run with it. The snapshot
 * is filled in here for campaigns that predate it.
 */
async function promptForCampaign(
  db: Database,
  campaign: Campaign,
  kind: "company" | "title",
): Promise<{ version: number; content: string } | null> {
  const snapshot =
    kind === "company" ? campaign.companyPromptVersion : campaign.titlePromptVersion;

  const rows = await db
    .select({ version: prompts.version, content: prompts.content })
    .from(prompts)
    .where(
      and(
        eq(prompts.campaignId, campaign.id),
        eq(prompts.kind, kind),
        snapshot === null ? undefined : eq(prompts.version, snapshot),
      ),
    )
    .orderBy(desc(prompts.version))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  if (snapshot === null) {
    // A campaign without a snapshot: record the version that is being used so
    // the leads table can report it.
    await db
      .update(campaigns)
      .set(
        kind === "company"
          ? { companyPromptVersion: row.version }
          : { titlePromptVersion: row.version },
      )
      .where(eq(campaigns.id, campaign.id));
  }

  return { version: row.version, content: row.content };
}

type StageResult = {
  nextStage: string;
  nextStatus: string;
  stats: PipelineStats;
  done: boolean;
};

/**
 * Run one stage and advance the campaign.
 *
 * The caller must already hold the lease.
 */
async function runStage(
  db: Database,
  campaign: Campaign,
  stage: string,
  stats: PipelineStats,
  deadlineAt: number,
): Promise<StageResult> {
  const started = Date.now();
  const campaignId = campaign.id;

  switch (stage) {
    case "clean": {
      const result = await runCleanStage(db, campaignId);
      const next: PipelineStats = {
        ...stats,
        imported: result.imported,
        blank_email: result.blank_email,
        malformed_email: result.malformed_email,
        duplicate_email: result.duplicate_email,
        after_cleaning: result.after_cleaning,
        unique_companies: result.unique_companies,
        unique_titles: result.unique_titles,
        companies_scored: 0,
        titles_scored: 0,
      };
      assertStatsInvariants(next, "preprocess");
      await logEvent(db, campaignId, "clean", "Cleaning finished", "info", {
        imported: result.imported,
        afterCleaning: result.after_cleaning,
        blank: result.blank_email,
        malformed: result.malformed_email,
        duplicate: result.duplicate_email,
        durationMs: Date.now() - started,
      });
      // Prompt generation is the tail of the clean stage.
      return { nextStage: "company_fit", nextStatus: "company_fit", stats: next, done: false };
    }

    case "company_fit": {
      const prompt = await promptForCampaign(db, campaign, "company");
      if (!prompt) {
        // The prompt stage has not run yet; generate it from the ICP first.
        // Prompt generation is its own tick: a provider call can take longer
        // than the tick budget, and the classification must not start before
        // the instruction it uses exists.
        await db
          .update(campaigns)
          .set({ status: "prompting", updatedAt: new Date() })
          .where(eq(campaigns.id, campaignId));

        const controller = new AbortController();
        const remaining = Math.max(0, deadlineAt - Date.now());
        const timer = setTimeout(() => controller.abort(), remaining);
        timer.unref?.();

        let generated: Awaited<ReturnType<typeof runPromptStage>>;
        try {
          generated = await runPromptStage(db, campaignId, campaign.icpText ?? "", controller.signal);
        } finally {
          clearTimeout(timer);
          controller.abort();
        }

        await db
          .update(campaigns)
          .set({
            status: "company_fit",
            companyPromptVersion: generated.companyPromptVersion,
            titlePromptVersion: generated.titlePromptVersion,
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, campaignId));

        await logEvent(db, campaignId, "company_fit", "Prompts generated from the ICP", "info", {
          companyPromptVersion: generated.companyPromptVersion,
          titlePromptVersion: generated.titlePromptVersion,
          durationMs: Date.now() - started,
        });

        // The next tick classifies with the generated instruction.
        return {
          nextStage: "company_fit",
          nextStatus: "company_fit",
          stats: { ...stats, companies_scored: 0, titles_scored: 0 },
          done: false,
        };
      }

      const settings = await getPipelineSettings(db);
      const result = await runCompanyFitStage(
        db,
        campaignId,
        prompt.version,
        prompt.content,
        settings.companyBatchSize,
        settings.concurrency,
        deadlineAt,
      );

      // The report counts leads, not companies: a company fit verdict applies
      // to every lead of that company.
      const leadCounts = await db
        .select({
          fit: sql<number>`count(*) FILTER (WHERE company_fit = 'fit')::int`,
          noFit: sql<number>`count(*) FILTER (WHERE company_fit = 'no_fit')::int`,
          errors: sql<number>`count(*) FILTER (WHERE company_fit = 'error')::int`,
        })
        .from(leads)
        .where(and(eq(leads.campaignId, campaignId), eq(leads.status, "active")));

      const next: PipelineStats = {
        ...stats,
        company_fit: Number(leadCounts[0]?.fit ?? 0),
        company_no_fit: Number(leadCounts[0]?.noFit ?? 0),
        company_errors: Number(leadCounts[0]?.errors ?? 0),
        companies_scored: result.scored,
        title_fit: 0,
        title_no_fit: 0,
        title_errors: 0,
        titles_scored: 0,
      };

      // The stage is only complete once every company has a verdict; until
      // then the funnel totals would not add up.
      const complete = result.remaining === 0;
      assertStatsInvariants(next, complete ? "company_fit" : "preprocess");

      await logEvent(
        db,
        campaignId,
        "company_fit",
        complete ? "Company fit finished" : "Company fit partially scored",
        "info",
        {
          companiesScored: result.scored,
          uniqueCompanies: result.unique_total,
          remaining: result.remaining,
          fit: result.fit,
          noFit: result.no_fit,
          errors: result.errors,
          durationMs: Date.now() - started,
        },
      );

      if (!complete) {
        return { nextStage: "company_fit", nextStatus: "company_fit", stats: next, done: false };
      }

      return { nextStage: "title_fit", nextStatus: "title_fit", stats: next, done: false };
    }

    case "title_fit": {
      const prompt = await promptForCampaign(db, campaign, "title");
      if (!prompt) {
        throw new Error("The title-fit prompt is missing.");
      }

      const settings = await getPipelineSettings(db);
      const result = await runTitleFitStage(
        db,
        campaignId,
        prompt.version,
        prompt.content,
        settings.titleBatchSize,
        settings.concurrency,
        deadlineAt,
      );

      const leadCounts = await db
        .select({
          fit: sql<number>`count(*) FILTER (WHERE title_fit = 'fit')::int`,
          noFit: sql<number>`count(*) FILTER (WHERE title_fit = 'no_fit')::int`,
          errors: sql<number>`count(*) FILTER (WHERE title_fit = 'error')::int`,
        })
        .from(leads)
        .where(
          and(
            eq(leads.campaignId, campaignId),
            eq(leads.status, "active"),
            eq(leads.companyFit, "fit"),
          ),
        );

      const next: PipelineStats = {
        ...stats,
        title_fit: Number(leadCounts[0]?.fit ?? 0),
        title_no_fit: Number(leadCounts[0]?.noFit ?? 0),
        title_errors: Number(leadCounts[0]?.errors ?? 0),
        titles_scored: result.scored,
      };

      const complete = result.remaining === 0;
      assertStatsInvariants(next, complete ? "title_fit" : "preprocess");

      await logEvent(
        db,
        campaignId,
        "title_fit",
        complete ? "Title fit finished" : "Title fit partially scored",
        "info",
        {
          titlesScored: result.scored,
          uniqueTitles: result.unique_total,
          remaining: result.remaining,
          fit: result.fit,
          noFit: result.no_fit,
          errors: result.errors,
          durationMs: Date.now() - started,
        },
      );

      if (!complete) {
        return { nextStage: "title_fit", nextStatus: "title_fit", stats: next, done: false };
      }

      return { nextStage: "finalize", nextStatus: "finalizing", stats: next, done: false };
    }

    case "finalize": {
      const result = await runFinalizeStage(db, campaignId);

      const qualifiedCount = await db
        .select({ count: sql<number>`count(*) FILTER (WHERE status = 'qualified')::int` })
        .from(leads)
        .where(eq(leads.campaignId, campaignId));

      const next: PipelineStats = {
        ...stats,
        personal_email: result.personal_email,
        domain_mismatch: result.domain_mismatch,
        qualified: Number(qualifiedCount[0]?.count ?? 0),
      };
      assertStatsInvariants(next, "final");
      await logEvent(db, campaignId, "finalize", "Final list saved", "info", {
        qualified: next.qualified,
        personalEmail: result.personal_email,
        domainMismatch: result.domain_mismatch,
        durationMs: Date.now() - started,
      });
      return { nextStage: "done", nextStatus: "completed", stats: next, done: true };
    }

    default: {
      throw new Error(`Unknown pipeline stage: ${stage}`);
    }
  }
}

/**
 * Keep the lease alive while a stage runs.
 *
 * A stage can take longer than the lease TTL - prompt generation alone can
 * spend a minute on the provider - and a second tab must not be able to take
 * the campaign over mid-stage. The heartbeat refreshes the lease every third
 * of the TTL.
 */
function startLeaseHeartbeat(
  db: Database,
  campaignId: string,
  owner: string,
): () => void {
  const ttlMs = getEnv().LEASE_TTL_MS;
  const intervalMs = Math.max(5_000, Math.floor(ttlMs / 3));

  const timer = setInterval(() => {
    void renewLease(db, campaignId, owner).catch(() => {
      // A failed renewal is not fatal: the tick still owns the lease until it
      // expires, and the next renewal usually succeeds.
    });
  }, intervalMs);

  // Never keep the process alive just for the heartbeat.
  timer.unref?.();

  return () => clearInterval(timer);
}

/**
 * Run one tick for a campaign.
 *
 * Returns `{ran: false}` when the campaign is not runnable, another worker
 * holds the lease, or the budget is exhausted.
 */
export async function runTick(
  db: Database,
  campaignId: string,
  options: TickOptions = {},
): Promise<TickOutcome> {
  const owner = options.owner ?? DEFAULT_OWNER;
  const budgetMs = options.budgetMs ?? getEnv().TICK_BUDGET_MS;
  const deadlineAt = Date.now() + budgetMs;

  const campaign = await acquireLease(db, campaignId, owner);
  if (!campaign) {
    return {
      ran: false,
      stage: null,
      status: null,
      stats: emptyPipelineStats(),
      done: false,
      reason: "busy",
    };
  }

  const stopHeartbeat = startLeaseHeartbeat(db, campaignId, owner);

  try {
    // A stop request flips the status to `stopping`; honour it before the
    // next stage starts.
    if (campaign.status === "stopping" || campaign.status === "paused") {
      await db
        .update(campaigns)
        .set({ status: "paused", updatedAt: new Date() })
        .where(eq(campaigns.id, campaignId));
      await logEvent(db, campaignId, campaign.stage, "Campaign paused", "warn");
      return {
        ran: true,
        stage: campaign.stage,
        status: "paused",
        stats: await readStats(db, campaignId),
        done: false,
      };
    }

    if (campaign.status === "completed" || campaign.status === "completed_with_errors") {
      return {
        ran: false,
        stage: campaign.stage,
        status: campaign.status,
        stats: await readStats(db, campaignId),
        done: true,
        reason: "already_complete",
      };
    }

    if (!RUNNABLE_STATUSES.has(campaign.status)) {
      // Draft, importing and failed campaigns have nothing for the engine to
      // do; the import is driven by the browser and failed jobs are retried
      // explicitly.
      return {
        ran: false,
        stage: campaign.stage,
        status: campaign.status,
        stats: await readStats(db, campaignId),
        done: false,
        reason: "not_runnable",
      };
    }

    const stats = await readStats(db, campaignId);
    const result = await runStage(db, campaign, campaign.stage, stats, deadlineAt);

    // The update only lands while this tick still owns the lease. If the
    // lease expired and another worker (or a re-run) took the campaign over,
    // that worker owns the state now and this tick must not overwrite it.
    await db
      .update(campaigns)
      .set({
        stats: result.stats as never,
        status: result.nextStatus as never,
        stage: result.nextStage as never,
        ...(result.done ? { completedAt: new Date(), lastError: null } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.leaseOwner, owner)));

    await renewLease(db, campaignId, owner);

    return {
      ran: true,
      stage: result.nextStage,
      status: result.nextStatus,
      stats: result.stats,
      done: result.done,
    };
  } catch (error) {
    const message = (error as Error).message;
    await db
      .update(campaigns)
      .set({ lastError: message.slice(0, 1000), updatedAt: new Date() })
      .where(eq(campaigns.id, campaignId));
    await logEvent(db, campaignId, campaign.stage, `Tick failed: ${message}`, "error");
    return {
      ran: true,
      stage: campaign.stage,
      status: campaign.status,
      stats: await readStats(db, campaignId),
      done: false,
      reason: message,
    };
  } finally {
    stopHeartbeat();
    await releaseLease(db, campaignId, owner);
  }
}
