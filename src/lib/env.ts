import { z } from "zod";

/**
 * Server-side environment contract.
 *
 * Validation is lazy on purpose: `next build` must be able to compile the app
 * without production secrets present (fresh clones, CI, evaluation).
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    // --- Database ---------------------------------------------------------
    DATABASE_URL: z.string().url().optional(),
    DATABASE_URL_UNPOOLED: z.string().url().optional(),

    // --- LLM --------------------------------------------------------------
    LLM_PROVIDER: z.enum(["openai-compatible", "mock"]).default("openai-compatible"),
    LLM_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
    LLM_API_KEY: z.string().min(1).optional(),
    LLM_MODEL: z.string().min(1).optional(),
    LLM_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(6),
    LLM_COMPANY_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    LLM_TITLE_BATCH_SIZE: z.coerce.number().int().min(1).max(200).default(40),
    LLM_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(180_000).default(60_000),

    // --- Job engine -------------------------------------------------------
    APP_URL: z.string().url().default("http://localhost:3000"),
    WORKER_SECRET: z.string().min(8).default("dev-only-change-me"),
    TICK_BUDGET_MS: z.coerce.number().int().min(5_000).max(280_000).default(45_000),
    LEASE_TTL_MS: z.coerce.number().int().min(30_000).max(600_000).default(90_000),

    // --- Limits -----------------------------------------------------------
    MAX_CSV_ROWS: z.coerce.number().int().min(1).max(200_000).default(50_000),
    MAX_ICP_BYTES: z.coerce.number().int().min(1_000).max(20_000_000).default(4_194_304),
  })
  .superRefine((value, ctx) => {
    if (value.LLM_PROVIDER === "openai-compatible") {
      if (!value.LLM_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["LLM_API_KEY"],
          message: "LLM_API_KEY is required when LLM_PROVIDER=openai-compatible",
        });
      }
      if (!value.LLM_MODEL) {
        ctx.addIssue({
          code: "custom",
          path: ["LLM_MODEL"],
          message: "LLM_MODEL is required when LLM_PROVIDER=openai-compatible",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  cached = parsed.data;
  return cached;
}

export function resetEnvCacheForTests(): void {
  cached = null;
}
