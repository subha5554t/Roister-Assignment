import { eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { getEnv } from "@/lib/env";
import {
  pipelineSettingsSchema,
  type PipelineSettings,
} from "@/lib/pipeline-settings";
import { appSettings } from "@/server/db/schema";
import type * as schema from "@/server/db/schema";

type Database = PostgresJsDatabase<typeof schema>;

/** One JSON row keeps settings easy to evolve without a migration. */
const SETTINGS_KEY = "pipeline";

export function defaultPipelineSettings(): PipelineSettings {
  const env = getEnv();
  return {
    companyBatchSize: env.LLM_COMPANY_BATCH_SIZE,
    titleBatchSize: env.LLM_TITLE_BATCH_SIZE,
    concurrency: env.LLM_CONCURRENCY,
  };
}

/**
 * Stored settings win when valid; otherwise fall back to environment defaults.
 * A corrupt row must never break the settings page.
 */
export async function getPipelineSettings(db: Database): Promise<PipelineSettings> {
  const [row] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, SETTINGS_KEY))
    .limit(1);

  const parsed = pipelineSettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : defaultPipelineSettings();
}

export async function savePipelineSettings(
  db: Database,
  settings: PipelineSettings,
): Promise<PipelineSettings> {
  const validated = pipelineSettingsSchema.parse(settings);

  await db
    .insert(appSettings)
    .values({ key: SETTINGS_KEY, value: validated })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: validated, updatedAt: new Date() },
    });

  return validated;
}
