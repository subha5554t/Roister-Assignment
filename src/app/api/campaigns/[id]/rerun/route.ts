import { NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { emptyPipelineStats, type PipelineStats } from "@/core/stats";
import { jsonNoStore, notFoundError, serverError, validationError } from "@/lib/http";
import { getDb } from "@/server/db/client";
import { campaigns, jobEvents, leads, prompts } from "@/server/db/schema";
import { getCampaign } from "@/server/repos/campaigns";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

const bodySchema = z.object({
  kind: z.enum(["company", "title"]),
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
 * Re-run a campaign with the current prompt version.
 *
 * "Save & re-run" in the Prompts tab saves an edited prompt and then asks
 * for the campaign to be scored again with it. Only the edited kind is
 * re-scored: the other kind keeps its verdicts, because its prompt did not
 * change.
 *
 * The fit results are cached per prompt version, so a new version is scored
 * from scratch while an unchanged version is re-used from the cache.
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
  const { kind } = parsed.data;

  try {
    const db = getDb();
    const campaign = await getCampaign(db, id);
    if (!campaign) return notFoundError("Campaign not found");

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

    // The latest prompt of this kind is the one the re-run will use.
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
          ? { companyPromptVersion: latest.version }
          : { titlePromptVersion: latest.version }),
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, id));

    await db.insert(jobEvents).values({
      campaignId: id,
      level: "info",
      stage: kind === "company" ? "company_fit" : "title_fit",
      message: `Re-run requested for the ${kind}-fit prompt (v${latest.version})`,
      meta: { kind, promptVersion: latest.version },
    });

    return jsonNoStore({
      ok: true,
      kind,
      promptVersion: latest.version,
      stage: kind === "company" ? "company_fit" : "title_fit",
    });
  } catch (error) {
    return serverError("Failed to re-run the campaign", error);
  }
}
