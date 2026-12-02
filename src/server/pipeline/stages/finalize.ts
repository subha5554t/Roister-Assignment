import { and, eq, inArray, sql } from "drizzle-orm";
import { checkEmailCompanyDomain } from "@/core/domain";
import { leads } from "@/server/db/schema";
import type { Database } from "@/server/repos/campaigns";

/**
 * Finalize stage - the post-fit data checks.
 *
 * A lead qualifies only when the company fit, the title fit and every data
 * check pass. The spec order for the data checks is personal email first,
 * then domain matching; a lead is counted exactly once.
 */

export type FinalizeStageResult = {
  personal_email: number;
  domain_mismatch: number;
  qualified: number;
};

/** How many lead ids go into one UPDATE. Keeps the statement under the parameter limit. */
const UPDATE_BATCH_SIZE = 1000;

/**
 * Write the drop reason for a set of leads.
 *
 * The rows are grouped by detail and written in batches. One UPDATE per row
 * looked harmless on the 337-row sample, but a 30k campaign where most leads
 * fail the domain check issued 18k single-row statements and took 46 seconds,
 * which is longer than a tick is allowed to run.
 */
async function dropLeads(
  db: Database,
  campaignId: string,
  entries: Array<{ id: number; detail: string }>,
  reason: "personal_email" | "domain_mismatch",
): Promise<void> {
  const byDetail = new Map<string, number[]>();
  for (const entry of entries) {
    const ids = byDetail.get(entry.detail);
    if (ids) ids.push(entry.id);
    else byDetail.set(entry.detail, [entry.id]);
  }

  for (const [detail, ids] of byDetail) {
    for (let offset = 0; offset < ids.length; offset += UPDATE_BATCH_SIZE) {
      const chunk = ids.slice(offset, offset + UPDATE_BATCH_SIZE);
      await db
        .update(leads)
        .set({
          status: "dropped",
          dropReason: reason,
          dropDetail: detail,
          updatedAt: new Date(),
        })
        .where(and(eq(leads.campaignId, campaignId), inArray(leads.id, chunk)));
    }
  }
}

export async function runFinalizeStage(db: Database, campaignId: string): Promise<FinalizeStageResult> {
  // 1. Drop the leads that failed a fit stage. A company no-fit is recorded on
  //    every lead of that company; a title no-fit only on company-fit leads.
  await db.execute(sql`
    UPDATE leads
    SET status = 'dropped',
        drop_reason = 'company_no_fit',
        drop_detail = coalesce(company_fit_reason, 'Company does not match the ICP'),
        updated_at = now()
    WHERE campaign_id = ${campaignId}
      AND status = 'active'
      AND company_fit IN ('no_fit', 'error')
  `);

  await db.execute(sql`
    UPDATE leads
    SET status = 'dropped',
        drop_reason = 'title_no_fit',
        drop_detail = coalesce(title_fit_reason, 'Title does not match the ICP'),
        updated_at = now()
    WHERE campaign_id = ${campaignId}
      AND status = 'active'
      AND company_fit = 'fit'
      AND title_fit IN ('no_fit', 'error')
  `);

  // 2. The remaining leads passed both fits; run the data checks.
  const candidates = await db
    .select({
      id: leads.id,
      emailNorm: leads.emailNorm,
      companyWebsite: leads.raw,
    })
    .from(leads)
    .where(
      and(
        eq(leads.campaignId, campaignId),
        eq(leads.status, "active"),
        eq(leads.companyFit, "fit"),
        eq(leads.titleFit, "fit"),
      ),
    );

  const personal: Array<{ id: number; detail: string }> = [];
  const mismatch: Array<{ id: number; detail: string }> = [];
  const qualified: number[] = [];

  for (const candidate of candidates) {
    const raw = (candidate.companyWebsite ?? {}) as Record<string, unknown>;
    const website =
      typeof raw["companyWebsite"] === "string"
        ? (raw["companyWebsite"] as string)
        : typeof raw["Company Website"] === "string"
          ? (raw["Company Website"] as string)
          : typeof raw["Company website"] === "string"
            ? (raw["Company website"] as string)
            : null;

    const check = checkEmailCompanyDomain(candidate.emailNorm, website);
    if (!check.ok) {
      if (check.reason === "personal_email") {
        personal.push({ id: candidate.id, detail: "Personal email provider" });
      } else {
        // `no_company_domain` means the file did not carry a company website,
        // so the mismatch cannot be proven either way.
        const detail =
          check.detail === "no_company_domain"
            ? "No company domain in the source data"
            : check.detail === "invalid_email"
              ? "The email address could not be parsed"
              : "Email domain does not match the company domain";
        mismatch.push({ id: candidate.id, detail });
      }
    } else {
      qualified.push(candidate.id);
    }
  }

  await dropLeads(db, campaignId, personal, "personal_email");
  await dropLeads(db, campaignId, mismatch, "domain_mismatch");

  for (let offset = 0; offset < qualified.length; offset += UPDATE_BATCH_SIZE) {
    const chunk = qualified.slice(offset, offset + UPDATE_BATCH_SIZE);
    await db
      .update(leads)
      .set({ status: "qualified", dropReason: null, dropDetail: null, updatedAt: new Date() })
      .where(and(eq(leads.campaignId, campaignId), inArray(leads.id, chunk)));
  }

  return {
    personal_email: personal.length,
    domain_mismatch: mismatch.length,
    qualified: qualified.length,
  };
}