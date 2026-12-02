import { eq, sql, and, desc } from "drizzle-orm";
import { campaigns, prompts, type Prompt } from "@/server/db/schema";
import type { Database } from "@/server/repos/campaigns";

export type { Prompt };

/** Insert a prompt record. Returns the inserted row. */
export async function insertPrompt(
  db: Database,
  input: {
    campaignId: string;
    kind: "company" | "title";
    version: number;
    content: string;
    source: "generated" | "edited";
  },
): Promise<Prompt> {
  const [row] = await db.insert(prompts).values(input).returning();
  return row;
}

/** Get the latest generated prompt of a given kind for a campaign. */
export async function getLatestPrompt(
  db: Database,
  campaignId: string,
  kind: "company" | "title",
): Promise<Prompt | null> {
  const [row] = await db
    .select()
    .from(prompts)
    .where(
      and(
        eq(prompts.campaignId, campaignId),
        eq(prompts.kind, kind === "company" ? "company" : "title"),
      ),
    )
    .orderBy(sql`${prompts.version} desc`)
    .limit(1);
  return row ?? null;
}

/** List all prompts for a campaign. */
export async function listPrompts(
  db: Database,
  campaignId: string,
): Promise<Prompt[]> {
  return await db
    .select()
    .from(prompts)
    .where(eq(prompts.campaignId, campaignId))
    .orderBy(sql`${prompts.kind}, ${prompts.version} desc`);
}

/** Update a prompt's source from "generated" to "edited". */
export async function markPromptEdited(
  db: Database,
  promptId: string,
): Promise<void> {
  await db
    .update(prompts)
    .set({ source: "edited" })
    .where(eq(prompts.id, promptId));
}

/** Increment the prompt version counter for a campaign's kind, returning the new version. */
export async function nextPromptVersion(
  db: Database,
  campaignId: string,
  kind: "company" | "title",
): Promise<number> {
  const maxVersionRow = await db
    .select({ maxVersion: sql`max(${prompts.version})` })
    .from(prompts)
    .where(
      and(
        eq(prompts.campaignId, campaignId),
        eq(
          prompts.kind,
          kind === "company" ? "company" : "title",
        ),
      ),
    )
    .limit(1);

  const [row] = maxVersionRow;
  const newVersion = row ? Number(row.maxVersion) + 1 : 1;
  return newVersion;
}

/**
 * Create a new prompt version.
 *
 * The version number is allocated inside a transaction that first locks the
 * campaign row. Two concurrent saves for the same campaign therefore queue
 * behind that lock: the second one gets the next version instead of silently
 * overwriting the first one's content.
 */
export async function createPromptVersion(
  db: Database,
  input: {
    campaignId: string;
    kind: "company" | "title";
    content: string;
    source: "generated" | "edited";
  },
): Promise<Prompt> {
  return await db.transaction(async (tx) => {
    // Lock the campaign row for this transaction.
    await tx.execute(
      sql`SELECT id FROM ${campaigns} WHERE id = ${input.campaignId} FOR UPDATE`,
    );

    const [latest] = await tx
      .select({ version: prompts.version })
      .from(prompts)
      .where(
        and(eq(prompts.campaignId, input.campaignId), eq(prompts.kind, input.kind)),
      )
      .orderBy(desc(prompts.version))
      .limit(1);

    const version = (latest?.version ?? 0) + 1;

    const [row] = await tx
      .insert(prompts)
      .values({
        campaignId: input.campaignId,
        kind: input.kind,
        version,
        content: input.content,
        source: input.source,
      })
      .returning();

    return row;
  });
}

/** Record a batch of generated prompts for a campaign.
 *  Idempotent: if a (campaign_id, kind, version) already exists, it is replaced.
 */
export async function upsertPromptsBatch(
  db: Database,
  campaignId: string,
  kind: "company" | "title",
  newPrompts: { version: number; content: string; source: "generated" }[],
): Promise<void> {
  if (newPrompts.length === 0) return;

  await db.transaction(async (tx) => {
    // Ensure the version sequence is correct: the new batch starts at
    // (latest version + 1), and each prompt in the batch increments by 1.
    const latest = await getLatestPrompt(tx, campaignId, kind);
    const base = latest ? latest.version : 0;

    for (let i = 0; i < newPrompts.length; i += 1) {
      const version = base + i + 1;
      await tx
        .insert(prompts)
        .values({
          campaignId,
          kind,
          version,
          content: newPrompts[i].content,
          source: newPrompts[i].source,
        })
        .onConflictDoUpdate({
          target: [prompts.campaignId, prompts.kind, prompts.version],
          set: {
            content: newPrompts[i].content,
            source: newPrompts[i].source,
          },
        });
    }
  });
}
