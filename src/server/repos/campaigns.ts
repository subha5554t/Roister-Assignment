import { desc, eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  campaigns,
  type Campaign,
  type CampaignStats,
} from "@/server/db/schema";
import type * as schema from "@/server/db/schema";

type Database = PostgresJsDatabase<typeof schema>;

export async function getCampaign(db: Database, id: string): Promise<Campaign | null> {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  return row ?? null;
}

export async function listCampaigns(db: Database): Promise<Campaign[]> {
  return db.select().from(campaigns).orderBy(desc(campaigns.createdAt));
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
