import { z } from "zod";

/** A single chat message shared across LLM providers. */
export type LLMMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

/** Result of a plain-text generation. */
export type LLMTextResult = {
  text: string;
  model: string;
  provider: "openai-compatible" | "gemini" | "mock";
};

/** Result of a structured (JSON) generation, validated against a schema. */
export type LLMJsonResult<Output> = {
  output: Output;
  model: string;
  provider: "openai-compatible" | "gemini" | "mock";
};

/** Common interface every LLM provider must implement. */
export interface LLMClient {
  readonly provider: "openai-compatible" | "gemini" | "mock";
  readonly model: string;

  generateText(input: {
    messages: readonly LLMMessage[];
    temperature?: number;
    maxTokens?: number;
    /** Abort the request when the caller's time budget is spent. */
    signal?: AbortSignal;
  }): Promise<LLMTextResult>;

  generateJson<Output>(input: {
    messages: readonly LLMMessage[];
    schema: z.ZodSchema<Output>;
    temperature?: number;
    /** Abort the request when the caller's time budget is spent. */
    signal?: AbortSignal;
  }): Promise<LLMJsonResult<Output>>;
}
