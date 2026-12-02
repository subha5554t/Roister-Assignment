import { z } from "zod";
import { getEnv } from "@/lib/env";
import { GeminiClient } from "./gemini";
import type { LLMClient, LLMMessage } from "./types";

/** Deterministic offline client for demos, load tests, and CI without an API key. */
export class MockClient implements LLMClient {
  readonly provider = "mock" as const;
  readonly model = "mock";

  async generateText(input: {
    messages: readonly LLMMessage[];
    temperature?: number;
    maxTokens?: number;
  }): Promise<{ text: string; model: string; provider: "mock" }> {
    const lastUser = [...input.messages]
      .filter((m) => m.role === "user")
      .pop()?.content ?? "";
    return {
      text: `[mock] Mock response to: ${lastUser.slice(0, 120)}`,
      model: this.model,
      provider: "mock",
    };
  }

  async generateJson<Output>(input: {
    messages: readonly LLMMessage[];
    schema: z.ZodSchema<Output>;
    temperature?: number;
  }): Promise<{ output: Output; model: string; provider: "mock" }> {
    const output = input.schema.parse({});
    return { output, model: this.model, provider: "mock" };
  }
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
        baseUrl: env.LLM_BASE_URL,
      });

    case "openai-compatible":
      throw new Error(
        "openai-compatible LLM client is not yet implemented. Use LLM_PROVIDER=gemini or LLM_PROVIDER=mock.",
      );

    case "mock":
      return new MockClient();

    default:
      const _exhaustive: never = env.LLM_PROVIDER;
      throw new Error(`Unknown LLM provider: ${_exhaustive}`);
  }
}

export type { LLMClient, LLMMessage };
