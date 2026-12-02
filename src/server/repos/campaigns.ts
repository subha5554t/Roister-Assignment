import { desc, eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  campaigns,
  type Campaign,
  type CampaignStats,
} from "@/server/db/schema";
import type * as schema from "@/server/db/schema";

type Database = PostgresJsDatabase<typeof schema>;

export type CampaignSummary = {
  id: string;
  name: string;
  status: Campaign["status"];
  stage: Campaign["stage"];
  leads: number;
  createdAt: Date;
};

export async function getCampaign(db: Database, id: string): Promise<Campaign | null> {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  return row ?? null;
}

/**
 * Dashboard rows: only the columns the list needs, newest first.
 *
 * `leads` is the number of imported rows (the wireframe's Leads column). Once
 * the import stage has written `stats.imported`, that value wins so the
 * dashboard and the overview can never disagree; `totalRows` is the fallback
 * for rows created before stats exist.
 */
export async function listCampaignSummaries(db: Database): Promise<CampaignSummary[]> {
  const rows = await db
    .select({
      id: campaigns.id,
      name: campaigns.name,
      status: campaigns.status,
      stage: campaigns.stage,
      totalRows: campaigns.totalRows,
      stats: campaigns.stats,
      createdAt: campaigns.createdAt,
    })
    .from(campaigns)
    .orderBy(desc(campaigns.createdAt));

  return rows.map(({ totalRows, stats, ...row }) => ({
    ...row,
    leads: stats.imported ?? totalRows,
  }));
}

export async function listCampaigns(db: Database): Promise<Campaign[]> {
  return db.select().from(campaigns).orderBy(desc(campaigns.createdAt));
}

export async function createCampaign(db: Database, name: string): Promise<Campaign> {
  const [row] = await db.insert(campaigns).values({ name }).returning();
  return row;
}

/** Returns false when the campaign did not exist. */
export async function deleteCampaign(db: Database, id: string): Promise<boolean> {
  const deleted = await db
    .delete(campaigns)
    .where(eq(campaigns.id, id))
    .returning({ id: campaigns.id });
  return deleted.length > 0;
}

export async function updateCampaignStats(
  db: Database,
  id: string,
  stats: CampaignStats,
): Promise<void> {
  await db
    .update(campaigns)
    .set({ stats, updatedAt: new Date() })
    .where(eq(campaigns.id, id));
}
