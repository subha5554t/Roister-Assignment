import { and, desc, eq } from "drizzle-orm";
import { buildLLMClient } from "@/server/llm/client";
import { generatePrompts } from "@/server/llm/prompt-templates";
import { prompts } from "@/server/db/schema";
import type { Database } from "@/server/repos/campaigns";

/**
 * Prompt stage.
 *
 * Generates one company-fit instruction and one title-fit instruction from the
 * ICP and stores them as version 1 of each kind. Re-running the stage creates
 * the next version rather than overwriting, so the history of what was used
 * stays auditable and the fit cache stays keyed by the version that produced
 * it.
 */

export type PromptStageResult = {
  companyPromptVersion: number;
  titlePromptVersion: number;
  companyPrompt: string;
  titlePrompt: string;
};

async function currentVersion(
  db: Database,
  campaignId: string,
  kind: "company" | "title",
): Promise<number> {
  const rows = await db
    .select({ version: prompts.version })
    .from(prompts)
    .where(and(eq(prompts.campaignId, campaignId), eq(prompts.kind, kind)))
    .orderBy(desc(prompts.version))
    .limit(1);

  return rows[0]?.version ?? 0;
}

export async function runPromptStage(
  db: Database,
  campaignId: string,
  icpText: string,
  signal?: AbortSignal,
): Promise<PromptStageResult> {
  const client = buildLLMClient();
  const generated = await generatePrompts(icpText, client, { signal });

  const companyVersion = (await currentVersion(db, campaignId, "company")) + 1;
  const titleVersion = (await currentVersion(db, campaignId, "title")) + 1;

  await db.transaction(async (tx) => {
    await tx
      .insert(prompts)
      .values([
        {
          campaignId,
          kind: "company",
          version: companyVersion,
          content: generated.company_fit_prompt,
          source: "generated",
        },
        {
          campaignId,
          kind: "title",
          version: titleVersion,
          content: generated.title_fit_prompt,
          source: "generated",
        },
      ])
      .onConflictDoUpdate({
        target: [prompts.campaignId, prompts.kind, prompts.version],
        set: { content: generated.company_fit_prompt, source: "generated" },
      });

    await tx
      .update(prompts)
      .set({ content: generated.title_fit_prompt, source: "generated" })
      .where(
        and(
          eq(prompts.campaignId, campaignId),
          eq(prompts.kind, "title"),
          eq(prompts.version, titleVersion),
        ),
      );
  });

  return {
    companyPromptVersion: companyVersion,
    titlePromptVersion: titleVersion,
    companyPrompt: generated.company_fit_prompt,
    titlePrompt: generated.title_fit_prompt,
  };
}
