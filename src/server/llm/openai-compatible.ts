import { z } from "zod";
import {
  kindForStatus,
  LlmHttpError,
  parseRetryAfter,
  readHeader,
  withRetry,
} from "./retry";
import type {
  LLMClient,
  LLMJsonResult,
  LLMMessage,
  LLMTextResult,
} from "./types";

/**
 * OpenAI-compatible chat-completions client.
 *
 * Works with any provider that exposes `POST {baseUrl}/chat/completions`:
 * OpenAI, OpenRouter, Together, Groq, a local Ollama/vLLM gateway, and so on.
 * Structured output is requested with `response_format: {type:'json_object'}`,
 * then validated with zod.
 */
export class OpenAICompatibleClient implements LLMClient {
  readonly provider = "openai-compatible" as const;
  readonly model: string;

  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(input: { apiKey: string; model: string; baseUrl: string; timeoutMs?: number }) {
    this.apiKey = input.apiKey;
    this.model = input.model;
    this.baseUrl = input.baseUrl.replace(/\/+$/u, "");
    this.timeoutMs = input.timeoutMs ?? 60_000;
  }

  private headers(): HeadersInit {
    return {
      authorization: `Bearer ${this.apiKey}`,
      "content-type": "application/json",
    };
  }

  private url(): string {
    return `${this.baseUrl}/chat/completions`;
  }

  private async post(body: unknown, signal?: AbortSignal): Promise<string> {
    return withRetry(
      async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        const onAbort = () => controller.abort();
        signal?.addEventListener("abort", onAbort, { once: true });
        try {
          const response = await fetch(this.url(), {
            method: "POST",
            headers: this.headers(),
            body: JSON.stringify(body),
            signal: controller.signal,
          });

        if (!response.ok) {
          let detail = "";
          try {
            detail = JSON.stringify(await response.json());
          } catch {
            detail = await response.text();
          }
          throw new LlmHttpError(
            `LLM API error (${response.status}): ${detail}`,
            response.status,
            parseRetryAfter(readHeader(response, "retry-after")),
            kindForStatus(response.status),
          );
        }

        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };

        const text = data.choices?.[0]?.message?.content ?? "";
        if (!text) throw new Error("LLM returned no text content.");
        return text;
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        }
      },
      { signal },
    );
  }

  async generateText(input: {
    messages: readonly LLMMessage[];
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
  }): Promise<LLMTextResult> {
    const text = await this.post(
      {
        model: this.model,
        messages: input.messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        temperature: input.temperature ?? 0.2,
        ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
      },
      input.signal,
    );

    return { text, model: this.model, provider: this.provider };
  }

  async generateJson<Output>(input: {
    messages: readonly LLMMessage[];
    schema: z.ZodSchema<Output>;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<LLMJsonResult<Output>> {
    const messages = [...input.messages];
    const last = messages[messages.length - 1];
    if (last && last.role === "user") {
      last.content =
        last.content + "\n\nRespond with valid JSON only. No markdown fences, no extra prose.";
    } else {
      messages.push({
        role: "user",
        content: "Respond with valid JSON only. No markdown fences, no extra prose.",
      });
    }

    const text = await this.post(
      {
        model: this.model,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        temperature: input.temperature ?? 0,
        response_format: { type: "json_object" },
      },
      input.signal,
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(
        `LLM returned invalid JSON: ${(error as Error).message}. Raw: ${text.slice(0, 500)}`,
      );
    }

    const result = input.schema.safeParse(parsed);
    if (!result.success) {
      throw new Error(
        `LLM JSON failed schema validation: ${result.error.issues
          .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
          .join("; ")}. Raw: ${text.slice(0, 500)}`,
      );
    }

    return { output: result.data, model: this.model, provider: this.provider };
  }
}
