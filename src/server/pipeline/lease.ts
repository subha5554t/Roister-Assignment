import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { getEnv } from "@/lib/env";
import { campaigns, type Campaign } from "@/server/db/schema";
import type { Database } from "@/server/repos/campaigns";

/**
 * Lease bookkeeping for the tick engine.
 *
 * A lease lets exactly one worker own a campaign at a time. The lease has a
 * TTL (`LEASE_TTL_MS`); if the owner dies, the lease expires and another tick
 * can take over. `heartbeat_at` is refreshed on every slice so the UI can show
 * that work is still happening.
 */

/** Statuses that still need work. A tick on any other status is a no-op. */
export const TICKABLE_STATUSES = ["cleaning", "prompting", "company_fit", "title_fit", "finalizing"] as const;

export type TickableStatus = (typeof TICKABLE_STATUSES)[number];

export function isTickableStatus(status: string): status is TickableStatus {
  return (TICKABLE_STATUSES as readonly string[]).includes(status);
}

/**
 * Try to take the lease for a campaign.
 *
 * The UPDATE is the lock: Postgres serialises concurrent writers on the same
 * row, and the WHERE clause only succeeds when no live lease exists. A losing
 * tick gets zero rows back and must exit quietly.
 */
export async function acquireLease(
  db: Database,
  campaignId: string,
  owner: string,
): Promise<Campaign | null> {
  const ttlMs = getEnv().LEASE_TTL_MS;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  const rows = await db
    .update(campaigns)
    .set({
      leaseOwner: owner,
      leaseExpiresAt: expiresAt,
      heartbeatAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(campaigns.id, campaignId),
        or(isNull(campaigns.leaseOwner), lt(campaigns.leaseExpiresAt, now)),
      ),
    )
    .returning();

  return rows[0] ?? null;
}

/** Extend the lease after a slice of work so long runs do not lose ownership. */
export async function renewLease(db: Database, campaignId: string, owner: string): Promise<void> {
  const ttlMs = getEnv().LEASE_TTL_MS;
  const now = new Date();
  await db
    .update(campaigns)
    .set({
      leaseExpiresAt: new Date(now.getTime() + ttlMs),
      heartbeatAt: now,
      updatedAt: now,
    })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.leaseOwner, owner)));
}

/** Release the lease so the next tick (or the watchdog) can take over. */
export async function releaseLease(db: Database, campaignId: string, owner: string): Promise<void> {
  await db
    .update(campaigns)
    .set({ leaseOwner: null, leaseExpiresAt: null, updatedAt: new Date() })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.leaseOwner, owner)));
}

/**
 * Clear a stale lease. Used by the watchdog when a campaign has been running
 * without a heartbeat for longer than the lease TTL.
 */
export async function clearStaleLease(db: Database, campaignId: string): Promise<void> {
  await db
    .update(campaigns)
    .set({ leaseOwner: null, leaseExpiresAt: null, updatedAt: new Date() })
    .where(
      and(
        eq(campaigns.id, campaignId),
        or(isNull(campaigns.leaseOwner), lt(campaigns.leaseExpiresAt, new Date())),
      ),
    );
}

/** True when a live lease is held by somebody. */
export async function hasLiveLease(db: Database, campaignId: string): Promise<boolean> {
  const rows = await db
    .select({ owner: campaigns.leaseOwner, expiresAt: campaigns.leaseExpiresAt })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);

  const row = rows[0];
  if (!row?.owner || !row.expiresAt) return false;
  return row.expiresAt.getTime() > Date.now();
}

/**
 * A campaign that should be picked up by a tick. Used by the worker loop and
 * the watchdog: any running status without a live lease.
 */
export async function listRunnableCampaigns(db: Database): Promise<Campaign[]> {
  const rows = await db
    .select()
    .from(campaigns)
    .where(
      and(
        sql`${campaigns.status} = ANY(${sql.raw(`ARRAY[${TICKABLE_STATUSES.map((s) => `'${s}'`).join(",")}]`)})`,
        or(isNull(campaigns.leaseOwner), lt(campaigns.leaseExpiresAt, new Date())),
      ),
    )
    .orderBy(campaigns.updatedAt);

  return rows;
}
