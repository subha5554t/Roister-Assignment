import { NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { emptyPipelineStats, type PipelineStats } from "@/core/stats";
import { jsonNoStore, notFoundError, serverError, validationError } from "@/lib/http";
import { getDb } from "@/server/db/client";
import { campaigns, jobEvents, leads, prompts } from "@/server/db/schema";
import { getCampaign } from "@/server/repos/campaigns";
import { createPromptVersion } from "@/server/repos/prompts";
import { acquireLease, releaseLease } from "@/server/pipeline/lease";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

const bodySchema = z.object({
  kind: z.enum(["company", "title"]),
  /**
   * The edited instruction. When present it is stored as a new version in the
   * same transaction that resets the campaign, so "Save & re-run" is one
   * atomic action: either the new version exists and the campaign is reset,
   * or neither happened.
   */
  content: z.string().trim().min(1).max(20_000).optional(),
});

/**
 * Statuses a campaign can be in when a prompt is re-run.
 *
 * A campaign that is still importing has no clean data yet, and a campaign
 * that is stopping is about to pause, so neither may be re-run.
 */
const RERUNNABLE_STATUSES: ReadonlySet<string> = new Set([
  "cleaning",
  "prompting",
  "company_fit",
  "title_fit",
  "finalizing",
  "paused",
  "failed",
  "completed",
  "completed_with_errors",
]);

/**
 * Re-run a campaign with a prompt version.
 *
 * "Save & re-run" in the Prompts tab saves an edited prompt and then asks
 * for the campaign to be scored again with it. Only the edited kind is
 * re-scored: the other kind keeps its verdicts, because its prompt did not
 * change.
 *
 * The fit results are cached per prompt version, so a new version is scored
 * from scratch while an unchanged version is re-used from the cache.
 *
 * The re-run holds the campaign lease while it resets the state, so it can
 * never race a tick that is scoring the campaign with the old prompt.
 */
export async function POST(
  request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const { kind, content } = parsed.data;

  const db = getDb();
  const owner = `rerun-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

  // The lease is the lock: while the re-run holds it no tick can score the
  // campaign, and a tick that arrives in between simply waits for the next
  // polling round.
  const campaign = await acquireLease(db, id, owner);
  if (!campaign) {
    // No lease: either the campaign does not exist or a tick owns it.
    const existing = await getCampaign(db, id);
    if (!existing) return notFoundError("Campaign not found");
    return NextResponse.json(
      { error: "The campaign is busy processing - try again in a moment." },
      { status: 409 },
    );
  }

  try {
    if (!RERUNNABLE_STATUSES.has(campaign.status)) {
      return NextResponse.json(
        { error: `A campaign in status "${campaign.status}" cannot be re-run.` },
        { status: 409 },
      );
    }

    const stats: PipelineStats = { ...emptyPipelineStats(), ...campaign.stats };

    if ((stats.after_cleaning ?? 0) === 0) {
      return NextResponse.json(
        { error: "The campaign has no cleaned leads to re-score yet." },
        { status: 409 },
      );
    }

    if (kind === "title") {
      const [companyFits] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(leads)
        .where(and(eq(leads.campaignId, id), eq(leads.companyFit, "fit")));
      if (Number(companyFits?.count ?? 0) === 0) {
        return NextResponse.json(
          { error: "Company fit has not run yet - there is nothing to re-score." },
          { status: 409 },
        );
      }
    }

    // The prompt the re-run will use: the edited text as a new version, or
    // the latest stored version of that kind.
    let version: number;
    if (content !== undefined) {
      const created = await createPromptVersion(db, {
        campaignId: id,
        kind,
        content,
        source: "edited",
      });
      version = created.version;
    } else {
      const [latest] = await db
        .select({ version: prompts.version })
        .from(prompts)
        .where(and(eq(prompts.campaignId, id), eq(prompts.kind, kind)))
        .orderBy(desc(prompts.version))
        .limit(1);

      if (!latest) {
        return NextResponse.json(
          { error: `There is no ${kind}-fit prompt to run yet.` },
          { status: 409 },
        );
      }
      version = latest.version;
    }

    if (kind === "company") {
      // Every lead that a fit stage or a data check rejected comes back, and
      // both verdicts are cleared: the company fit decides which titles are
      // scored, so the title verdicts of the old company fit are stale.
      await db.execute(sql`
        UPDATE leads
        SET status = 'active',
            drop_reason = NULL,
            drop_detail = NULL,
            company_fit = NULL,
            company_fit_reason = NULL,
            title_fit = NULL,
            title_fit_reason = NULL,
            updated_at = now()
        WHERE campaign_id = ${id}
          AND (
            status = 'qualified'
            OR drop_reason IN ('company_no_fit', 'title_no_fit', 'personal_email', 'domain_mismatch')
          )
      `);
      // Leads that are still active keep a verdict of the previous prompt
      // version; clear it so the list never mixes two versions.
      await db.execute(sql`
        UPDATE leads
        SET company_fit = NULL,
            company_fit_reason = NULL,
            title_fit = NULL,
            title_fit_reason = NULL,
            updated_at = now()
        WHERE campaign_id = ${id}
          AND status = 'active'
          AND drop_reason IS NULL
      `);
    } else {
      // The company fit is unchanged, so only the title verdicts and the
      // data-check drops are cleared.
      await db.execute(sql`
        UPDATE leads
        SET status = 'active',
            drop_reason = NULL,
            drop_detail = NULL,
            title_fit = NULL,
            title_fit_reason = NULL,
            updated_at = now()
        WHERE campaign_id = ${id}
          AND (
            status = 'qualified'
            OR drop_reason IN ('title_no_fit', 'personal_email', 'domain_mismatch')
          )
      `);
      await db.execute(sql`
        UPDATE leads
        SET title_fit = NULL,
            title_fit_reason = NULL,
            updated_at = now()
        WHERE campaign_id = ${id}
          AND status = 'active'
          AND drop_reason IS NULL
      `);
    }

    const nextStats: PipelineStats =
      kind === "company"
        ? {
            ...stats,
            company_fit: 0,
            company_no_fit: 0,
            company_errors: 0,
            title_fit: 0,
            title_no_fit: 0,
            title_errors: 0,
            personal_email: 0,
            domain_mismatch: 0,
            qualified: 0,
            companies_scored: 0,
            titles_scored: 0,
          }
        : {
            ...stats,
            title_fit: 0,
            title_no_fit: 0,
            title_errors: 0,
            personal_email: 0,
            domain_mismatch: 0,
            qualified: 0,
            titles_scored: 0,
          };

    await db
      .update(campaigns)
      .set({
        status: kind === "company" ? "company_fit" : "title_fit",
        stage: kind === "company" ? "company_fit" : "title_fit",
        stats: nextStats as never,
        completedAt: null,
        lastError: null,
        ...(kind === "company"
          ? { companyPromptVersion: version }
          : { titlePromptVersion: version }),
        updatedAt: new Date(),
      })
      .where(and(eq(campaigns.id, id), eq(campaigns.leaseOwner, owner)));

    await db.insert(jobEvents).values({
      campaignId: id,
      level: "info",
      stage: kind === "company" ? "company_fit" : "title_fit",
      message: `Re-run requested for the ${kind}-fit prompt (v${version})`,
      meta: { kind, promptVersion: version },
    });

    return jsonNoStore({
      ok: true,
      kind,
      promptVersion: version,
      stage: kind === "company" ? "company_fit" : "title_fit",
    });
  } catch (error) {
    return serverError("Failed to re-run the campaign", error);
  } finally {
    await releaseLease(db, id, owner);
  }
}
