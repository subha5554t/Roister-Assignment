import { z } from "zod";
import { getEnv } from "@/lib/env";
import { GeminiClient } from "./gemini";
import { OpenAICompatibleClient } from "./openai-compatible";
import type { LLMClient, LLMMessage } from "./types";

/**
 * Deterministic offline client for demos, load tests, and CI without an API
 * key.
 *
 * The mock must return *schema-valid* payloads, otherwise the pipeline cannot
 * be exercised end to end without a real provider. Verdicts are derived from a
 * stable hash of the request so results are reproducible across runs and
 * processes.
 */

/** FNV-1a: small, fast, stable across Node versions. */
function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Build a mock object that satisfies `schema` from the values the model was
 * asked about. The schema is inspected through its shape so the mock works
 * for any schema the pipeline uses.
 */
function buildMockOutput(schema: z.ZodType, seedText: string): unknown {
  const shape = (schema as unknown as { shape?: Record<string, z.ZodType> }).shape;
  if (!shape) {
    // A non-object schema: the hash decides between the enum members.
    const options = (schema as unknown as { options?: readonly string[] }).options;
    if (options && options.length > 0) {
      return options[stableHash(seedText) % options.length];
    }
    return {};
  }

  const output: Record<string, unknown> = {};
  for (const [key, fieldSchema] of Object.entries(shape)) {
    output[key] = buildMockValue(fieldSchema, `${seedText}:${key}`);
  }
  return output;
}

function buildMockValue(schema: z.ZodType, seed: string): unknown {
  const enumOptions = (schema as unknown as { options?: readonly string[] }).options;
  if (enumOptions && enumOptions.length > 0) {
    // "fit" wins more often than "no_fit" so the demo shows a realistic mix
    // rather than everything being dropped.
    const fitIndex = enumOptions.indexOf("fit");
    if (fitIndex >= 0) {
      return stableHash(seed) % 10 < 6 ? "fit" : "no_fit";
    }
    return enumOptions[stableHash(seed) % enumOptions.length];
  }

  const shape = (schema as unknown as { shape?: Record<string, z.ZodType> }).shape;
  if (shape) {
    return buildMockOutput(schema, seed);
  }

  const typeName = (schema as unknown as { _zod?: { def?: { type?: string } } })._zod?.def?.type;
  switch (typeName) {
    case "string":
      return `mock verdict for ${seed.slice(0, 24)}`;
    case "number":
      return stableHash(seed) % 100;
    case "boolean":
      return stableHash(seed) % 2 === 0;
    default:
      return {};
  }
}

/**
 * Rebuild a mock response as a JSON string so the shared parsing path
 * (fence stripping, zod validation, id matching) is exercised exactly as it
 * would be with a real provider.
 */
function mockJsonFor(schema: z.ZodType, messages: readonly LLMMessage[]): string {
  const lastUser = [...messages].filter((m) => m.role === "user").pop()?.content ?? "";
  const ids = extractIds(lastUser);
  const seed = lastUser;

  const output = buildMockOutput(schema, seed);
  if (ids.length > 0 && output && typeof output === "object" && "results" in output) {
    // One deterministic verdict per requested unit. The hash of the id keeps
    // the result stable across runs and processes, so a demo run is
    // reproducible while still showing a realistic mix of verdicts.
    (output as { results: unknown[] }).results = ids.map((id) => ({
      id,
      verdict: stableHash(id) % 10 < 6 ? "fit" : "no_fit",
      reason: `mock verdict for ${id}`,
    }));
  }

  return JSON.stringify(output);
}

/** Pull the unit ids out of the `<items>` block the classifier sends. */
function extractIds(userContent: string): string[] {
  const start = userContent.indexOf("<items>");
  const end = userContent.indexOf("</items>");
  if (start < 0 || end <= start) return [];

  try {
    const items = JSON.parse(userContent.slice(start + 7, end)) as unknown;
    if (!Array.isArray(items)) return [];
    return items
      .map((item) => (item as { id?: unknown })?.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

export class MockClient implements LLMClient {
  readonly provider = "mock" as const;
  readonly model = "mock";

  async generateText(input: {
    messages: readonly LLMMessage[];
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
  }): Promise<{ text: string; model: string; provider: "mock" }> {
    const lastUser = [...input.messages]
      .filter((m) => m.role === "user")
      .pop()?.content ?? "";
    return {
      text: `[mock] Mock response to: ${lastUser.slice(0, 120)}`,
      model: this.model,
      provider: this.provider,
    };
  }

  async generateJson<Output>(input: {
    messages: readonly LLMMessage[];
    schema: z.ZodSchema<Output>;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<{ output: Output; model: string; provider: "mock" }> {
    const json = mockJsonFor(input.schema, input.messages);
    const parsed = JSON.parse(json) as Output;
    const validated = input.schema.safeParse(parsed);
    if (!validated.success) {
      throw new Error(
        `Mock response failed schema validation: ${validated.error.issues
          .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
          .join("; ")}`,
      );
    }
    return { output: validated.data, model: this.model, provider: this.provider };
  }
}

/** Split the comma-separated fallback list into individual model ids. */
function parseModelFallbacks(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((model) => model.trim())
    .filter((model) => model.length > 0);
}

/**
 * Build the LLM client from the validated environment. Throws a clear error
 * if required LLM credentials are missing for the selected provider.
 */
export function buildLLMClient(): LLMClient {
  const env = getEnv();

  switch (env.LLM_PROVIDER) {
    case "gemini":
      if (!env.LLM_API_KEY || !env.LLM_MODEL) {
        throw new Error(
          "LLM_API_KEY and LLM_MODEL are required when LLM_PROVIDER=gemini. Set them in .env.",
        );
      }
      return new GeminiClient({
        apiKey: env.LLM_API_KEY,
        model: env.LLM_MODEL,
        fallbackModels: parseModelFallbacks(env.LLM_MODEL_FALLBACKS),
        baseUrl: env.LLM_BASE_URL,
        timeoutMs: env.LLM_TIMEOUT_MS,
      });

    case "openai-compatible":
      if (!env.LLM_API_KEY || !env.LLM_MODEL || !env.LLM_BASE_URL) {
        throw new Error(
          "LLM_API_KEY, LLM_MODEL and LLM_BASE_URL are required when LLM_PROVIDER=openai-compatible. Set them in .env.",
        );
      }
      return new OpenAICompatibleClient({
        apiKey: env.LLM_API_KEY,
        model: env.LLM_MODEL,
        baseUrl: env.LLM_BASE_URL,
        timeoutMs: env.LLM_TIMEOUT_MS,
      });

    case "mock":
      return new MockClient();

    default:
      const _exhaustive: never = env.LLM_PROVIDER;
      throw new Error(`Unknown LLM provider: ${_exhaustive}`);
  }
}

export type { LLMClient, LLMMessage };
