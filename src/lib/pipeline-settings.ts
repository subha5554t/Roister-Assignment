import { z } from "zod";

/** Editable pipeline knobs, stored in `app_settings` under the `pipeline` key. */
export const pipelineSettingsSchema = z.object({
  companyBatchSize: z.number().int().min(1).max(100),
  titleBatchSize: z.number().int().min(1).max(200),
  concurrency: z.number().int().min(1).max(20),
});

export type PipelineSettings = z.infer<typeof pipelineSettingsSchema>;

export const PIPELINE_SETTING_BOUNDS = {
  companyBatchSize: { min: 1, max: 100 },
  titleBatchSize: { min: 1, max: 200 },
  concurrency: { min: 1, max: 20 },
} as const;
