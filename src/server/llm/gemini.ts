import { z } from "zod";
import {
  kindForStatus,
  LlmHttpError,
  parseRetryAfter,
  readHeader,
  withRetry,
  type LlmErrorKind,
} from "./retry";
import type {
  LLMClient,
  LLMJsonResult,
  LLMMessage,
  LLMTextResult,
} from "./types";

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Models that already reported a provider-fatal failure (quota exhausted,
 * retired, not allowed for this key).
 *
 * The map is module-level on purpose: a new client is built for every stage,
 * and a model that is known to be exhausted should not be called again until
 * the process restarts. The expiry lets the model be probed again after a
 * while - a daily quota eventually resets.
 */
const exhaustedModels = new Map<string, { error: LlmHttpError; until: number }>();

/** How long a model stays skipped after a provider-fatal failure. */
const EXHAUSTED_TTL_MS = 30 * 60 * 1000;

/** Forget the exhausted models (tests). */
export function resetExhaustedModels(): void {
  exhaustedModels.clear();
}

/** Models that are currently known to be unusable. */
export function exhaustedModelList(): string[] {
  return [...exhaustedModels.keys()];
}

type GeminiErrorBody = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<{
      "@type"?: string;
      retryDelay?: string;
    }>;
  };
};

/** Read the provider's own retry hint (`details[].retryDelay`, e.g. "20s"). */
function retryDelayFromBody(body: GeminiErrorBody): number | null {
  for (const detail of body.error?.details ?? []) {
    if (detail["@type"]?.endsWith("RetryInfo") && detail.retryDelay) {
      const match = /^([\d.]+)s$/u.exec(detail.retryDelay);
      if (match?.[1]) return Math.round(Number(match[1]) * 1000);
    }
  }
  return null;
}

/**
 * Classify a Gemini failure.
 *
 * Gemini answers 429 for two very different situations: a short rate limit
 * (retry) and a daily free-tier quota that is exhausted (fail over to
 * another model). The message is the only place that distinguishes them.
 */
export function classifyGeminiError(
  status: number,
  body: GeminiErrorBody | null,
): { kind: LlmErrorKind; retryAfterMs: number | null } {
  const message = body?.error?.message ?? "";

  if (
    /limit exceeded|quota exceeded|per day limit|daily limit|exceeded your current quota/iu.test(
      message,
    )
  ) {
    return { kind: "quota", retryAfterMs: retryDelayFromBody(body!) };
  }

  if (/no longer available|is not found|not supported|model .* does not exist/iu.test(message)) {
    return { kind: "not_found", retryAfterMs: null };
  }

  if (status === 403 && !/quota/iu.test(message)) {
    return { kind: "auth", retryAfterMs: null };
  }

  return { kind: kindForStatus(status), retryAfterMs: null };
}

/**
 * Google Gemini LLM client.
 *
 * Maps the shared `LLMClient` interface onto Gemini's `generateContent`
 * REST API: https://ai.google.dev/gemini-api/docs
 *
 * System messages are collapsed into a single `systemInstruction`. User and
 * assistant messages become `contents`. Structured output is requested with
 * `responseMimeType: application/json` and validated with zod.
 *
 * The client supports a *model chain*: when the active model reports a
 * provider-fatal failure (the free tier allows a limited number of requests
 * per model per day), the next model in the chain takes over the same
 * request. This keeps a campaign running when one model runs out of quota.
 */
export class GeminiClient implements LLMClient {
  readonly provider = "gemini" as const;

  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly totalTimeoutMs: number;
  private readonly chain: string[];
  private activeModel: string;

  constructor(input: {
    apiKey: string;
    model: string;
    fallbackModels?: readonly string[];
    baseUrl?: string;
    timeoutMs?: number;
    /** Upper bound for the whole model chain, retries included. */
    totalTimeoutMs?: number;
  }) {
    this.apiKey = input.apiKey;
    this.baseUrl = input.baseUrl ?? GEMINI_BASE_URL;
    this.timeoutMs = input.timeoutMs ?? 60_000;
    this.totalTimeoutMs = input.totalTimeoutMs ?? this.timeoutMs * 2;

    const primary = input.model.replace(/^models\//u, "");
    const fallbacks = (input.fallbackModels ?? [])
      .map((model) => model.replace(/^models\//u, "").trim())
      .filter((model) => model.length > 0 && model !== primary);

    this.chain = [primary, ...fallbacks];
    this.activeModel = primary;
  }

  /** The model that served the most recent request. */
  get model(): string {
    return this.activeModel;
  }

  private headers(): HeadersInit {
    return {
      "x-goog-api-key": this.apiKey,
      "content-type": "application/json",
    };
  }

  private url(model: string): string {
    return `${this.baseUrl}/models/${model}:generateContent`;
  }

  private mapMessages(messages: readonly LLMMessage[]): {
    systemInstruction?: { parts: { text: string }[] };
    contents: Array<{ role: "user" | "model"; parts: { text: string }[] }>;
  } {
    const systemParts = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");

    const contents: Array<{ role: "user" | "model"; parts: { text: string }[] }> = [];
    for (const m of messages) {
      if (m.role === "system") continue;
      contents.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      });
    }

    return {
      ...(systemParts ? { systemInstruction: { parts: [{ text: systemParts }] } } : {}),
      contents,
    };
  }

  /** One HTTP round-trip against a specific model. */
  private async postTo(model: string, body: unknown, signal?: AbortSignal): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const response = await fetch(this.url(model), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        let body: GeminiErrorBody | null = null;
        let detail = "";
        try {
          body = (await response.json()) as GeminiErrorBody;
          detail = JSON.stringify(body);
        } catch {
          detail = await response.text();
        }

        const classified = classifyGeminiError(response.status, body);
        throw new LlmHttpError(
          `Gemini API error (${response.status}) on ${model}: ${detail}`,
          response.status,
          classified.retryAfterMs ?? parseRetryAfter(readHeader(response, "retry-after")),
          classified.kind,
        );
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      if (!text) {
        throw new Error("Gemini returned no text content.");
      }
      return text;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  /**
   * Send a request, failing over to the next model in the chain when the
   * active one reports a provider-fatal failure (quota, retired model, bad
   * key) or stays overloaded after its own retries.
   */
  private async post(body: unknown, signal?: AbortSignal): Promise<string> {
    let lastError: LlmHttpError | null = null;
    const deadlineAt = Date.now() + this.totalTimeoutMs;

    for (const model of this.chain) {
      if (signal?.aborted) throw new Error("The request was aborted.");
      if (Date.now() >= deadlineAt) break;

      const exhausted = exhaustedModels.get(model);
      if (exhausted && exhausted.until > Date.now()) {
        lastError = exhausted.error;
        continue;
      }

      try {
        this.activeModel = model;
        const text = await withRetry(() => this.postTo(model, body, signal), {
          attempts: 3,
          baseDelayMs: 750,
          signal,
        });
        return text;
      } catch (error) {
        if (!(error instanceof LlmHttpError)) throw error;

        lastError = error;

        const fatal =
          error.kind === "quota" || error.kind === "not_found" || error.kind === "auth";
        if (fatal) {
          exhaustedModels.set(model, { error, until: Date.now() + EXHAUSTED_TTL_MS });
          continue;
        }

        // A transient failure (overload, rate limit) is retried on the same
        // model first; when that did not help, the next model takes over.
        if (model !== this.chain[this.chain.length - 1]) continue;
        throw error;
      }
    }

    throw (
      lastError ??
      new LlmHttpError("Every model in the Gemini chain is unavailable.", 503, null, "quota")
    );
  }

  async generateText(input: {
    messages: readonly LLMMessage[];
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
  }): Promise<LLMTextResult> {
    const { systemInstruction, contents } = this.mapMessages(input.messages);

    const text = await this.post(
      {
        ...(systemInstruction ? { systemInstruction } : {}),
        contents,
        generationConfig: {
          temperature: input.temperature ?? 0.2,
          ...(input.maxTokens ? { maxOutputTokens: input.maxTokens } : {}),
        },
      },
      input.signal,
    );

    return { text, model: this.activeModel, provider: "gemini" };
  }

  async generateJson<Output>(input: {
    messages: readonly LLMMessage[];
    schema: z.ZodSchema<Output>;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<LLMJsonResult<Output>> {
    // Ask the model for JSON-only output, then validate with zod.
    const messages = [...input.messages];
    const last = messages[messages.length - 1];
    if (last && last.role === "user") {
      last.content =
        last.content +
        "\n\nRespond with valid JSON only. No markdown fences, no extra prose.";
    } else {
      messages.push({
        role: "user",
        content: "Respond with valid JSON only. No markdown fences, no extra prose.",
      });
    }

    const { systemInstruction, contents } = this.mapMessages(messages);

    const text = await this.post(
      {
        ...(systemInstruction ? { systemInstruction } : {}),
        contents,
        generationConfig: {
          temperature: input.temperature ?? 0.0,
          responseMimeType: "application/json",
        },
      },
      input.signal,
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`Gemini returned invalid JSON: ${(error as Error).message}. Raw: ${text.slice(0, 500)}`);
    }

    const result = input.schema.safeParse(parsed);
    if (!result.success) {
      throw new Error(
        `Gemini JSON failed schema validation: ${z
          .string()
          .safeParse(result.error.issues)
          .success ? JSON.stringify(result.error.issues) : String(result.error.issues)}. Raw: ${text.slice(0, 500)}`,
      );
    }

    return { output: result.data, model: this.activeModel, provider: "gemini" };
  }
}
