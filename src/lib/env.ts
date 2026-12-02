import { z } from "zod";

/**
 * Treat empty environment values as absent. `.env` files commonly contain
 * `LLM_MODEL=` placeholders, which must not fail `.min(1)` validation.
 */
const optionalString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

/** Same empty-as-absent rule, but a present value must be a real URL. */
const optionalUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().optional(),
);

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
    DATABASE_URL: optionalUrl,
    DATABASE_URL_UNPOOLED: optionalUrl,

    // --- LLM --------------------------------------------------------------
    LLM_PROVIDER: z.enum(["openai-compatible", "gemini", "mock"]).default("openai-compatible"),
    LLM_BASE_URL: optionalUrl,
    LLM_API_KEY: optionalString,
    LLM_MODEL: optionalString,
    /** Comma-separated models to try when the primary one is unavailable. */
    LLM_MODEL_FALLBACKS: optionalString,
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
    const needsKey = value.LLM_PROVIDER === "openai-compatible" || value.LLM_PROVIDER === "gemini";
    if (needsKey) {
      if (!value.LLM_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["LLM_API_KEY"],
          message: `LLM_API_KEY is required when LLM_PROVIDER=${value.LLM_PROVIDER}`,
        });
      }
      if (!value.LLM_MODEL) {
        ctx.addIssue({
          code: "custom",
          path: ["LLM_MODEL"],
          message: `LLM_MODEL is required when LLM_PROVIDER=${value.LLM_PROVIDER}`,
        });
      }
    }

    // openai-compatible needs a base URL; gemini uses Google's endpoint by default.
    if (value.LLM_PROVIDER === "openai-compatible" && !value.LLM_BASE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["LLM_BASE_URL"],
        message: "LLM_BASE_URL is required when LLM_PROVIDER=openai-compatible",
      });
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
