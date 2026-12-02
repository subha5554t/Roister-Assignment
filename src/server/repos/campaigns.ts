import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  campaignFiles,
  campaigns,
  importErrors,
  jobEvents,
  type Campaign,
  type CampaignStats,
} from "@/server/db/schema";
import type * as schema from "@/server/db/schema";

export type Database = PostgresJsDatabase<typeof schema>;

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

export type CreateCampaignWithIcpInput = {
  name: string;
  icpText: string;
  icpPages: number;
  icpFile: {
    filename: string;
    sizeBytes: number;
    bytes: Buffer;
  };
};

/**
 * Campaign + ICP file + creation event in one transaction: a campaign without
 * its ICP text can never enter the pipeline.
 */
export async function createCampaignWithIcp(
  db: Database,
  input: CreateCampaignWithIcpInput,
): Promise<Campaign> {
  return db.transaction(async (tx) => {
    const [campaign] = await tx
      .insert(campaigns)
      .values({
        name: input.name,
        status: "importing",
        stage: "import",
        icpText: input.icpText,
      })
      .returning();

    if (!campaign) throw new Error("campaign insert returned no row");

    await tx.insert(campaignFiles).values({
      campaignId: campaign.id,
      kind: "icp",
      filename: input.icpFile.filename,
      sizeBytes: input.icpFile.sizeBytes,
      bytes: input.icpFile.bytes,
    });

    await tx.insert(jobEvents).values({
      campaignId: campaign.id,
      level: "info",
      stage: "import",
      message: "Campaign created and ICP text extracted",
      meta: { pages: input.icpPages, characters: input.icpText.length },
    });

    return campaign;
  });
}

/** Records the authoritative row count and header order from an import chunk. */
export async function updateCampaignImport(
  db: Database,
  id: string,
  input: { totalRows: number; headerOrder: string[] },
): Promise<void> {
  await db
    .update(campaigns)
    .set({
      totalRows: input.totalRows,
      headerOrder: input.headerOrder,
      status: "importing",
      stage: "import",
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, id));
}

export type ImportErrorInput = {
  rowIndex: number;
  message: string;
  excerpt?: string | null;
};

/**
 * Import errors are replaced per chunk range, which makes a retried chunk
 * idempotent without needing a unique index on (campaign_id, row_index).
 */
export async function replaceImportErrors(
  db: Database,
  campaignId: string,
  startRow: number,
  rowCount: number,
  errors: readonly ImportErrorInput[],
): Promise<void> {
  if (rowCount === 0 && errors.length === 0) return;

  await db.transaction(async (tx) => {
    if (rowCount > 0) {
      await tx
        .delete(importErrors)
        .where(
          and(
            eq(importErrors.campaignId, campaignId),
            gte(importErrors.rowIndex, startRow),
            lt(importErrors.rowIndex, startRow + rowCount),
          ),
        );
    }

    if (errors.length > 0) {
      await tx.insert(importErrors).values(
        errors.map((error) => ({
          campaignId,
          rowIndex: error.rowIndex,
          message: error.message,
          excerpt: error.excerpt ?? null,
        })),
      );
    }
  });
}

export type ImportStatus = {
  receivedRows: number;
  leadRows: number;
  errorRows: number;
  missingRows: number[];
};

/** Row-level completeness check used by `/start` before cleaning may begin. */
export async function getImportStatus(
  db: Database,
  campaignId: string,
  totalRows: number,
): Promise<ImportStatus> {
  const counts = (await db.execute(sql`
    select
      (select count(*) from leads where campaign_id = ${campaignId})::int as lead_rows,
      (select count(*) from import_errors where campaign_id = ${campaignId})::int as error_rows,
      (select count(*) from (
        select row_index from leads where campaign_id = ${campaignId}
        union
        select row_index from import_errors where campaign_id = ${campaignId}
      ) received)::int as received_rows
  `)) as unknown as {
    lead_rows: number;
    error_rows: number;
    received_rows: number;
  }[];

  const missing =
    totalRows > 0
      ? ((await db.execute(sql`
          select g.row_index::int as row_index
          from generate_series(0, ${totalRows - 1}) as g(row_index)
          where not exists (
            select 1 from leads l
            where l.campaign_id = ${campaignId} and l.row_index = g.row_index
          )
          and not exists (
            select 1 from import_errors e
            where e.campaign_id = ${campaignId} and e.row_index = g.row_index
          )
          order by g.row_index
          limit 20
        `)) as unknown as { row_index: number }[])
      : [];

  return {
    receivedRows: counts[0]?.received_rows ?? 0,
    leadRows: counts[0]?.lead_rows ?? 0,
    errorRows: counts[0]?.error_rows ?? 0,
    missingRows: missing.map((row) => row.row_index),
  };
}

/** Finalises the import and hands the campaign to the cleaning stage. */
export async function markCampaignStarted(
  db: Database,
  id: string,
  csv: { filename: string; sizeBytes: number; rowCount: number },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(campaignFiles)
      .values({
        campaignId: id,
        kind: "csv",
        filename: csv.filename,
        sizeBytes: csv.sizeBytes,
        rowCount: csv.rowCount,
      })
      .onConflictDoUpdate({
        target: [campaignFiles.campaignId, campaignFiles.kind],
        set: {
          filename: csv.filename,
          sizeBytes: csv.sizeBytes,
          rowCount: csv.rowCount,
        },
      });

    await tx
      .update(campaigns)
      .set({
        status: "cleaning",
        stage: "clean",
        totalRows: csv.rowCount,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, id));

    await tx.insert(jobEvents).values({
      campaignId: id,
      level: "info",
      stage: "clean",
      message: "CSV import complete; queued for cleaning",
      meta: { rows: csv.rowCount },
    });
  });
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
