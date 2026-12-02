import { z } from "zod";
import type {
  LLMClient,
  LLMJsonResult,
  LLMMessage,
  LLMTextResult,
} from "./types";

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Google Gemini LLM client.
 *
 * Maps the shared `LLMClient` interface onto Gemini's `generateContent`
 * REST API: https://ai.google.dev/gemini-api/docs
 *
 * System messages are collapsed into a single `systemInstruction`. User and
 * assistant messages become `contents`. Structured output is requested with
 * `responseMimeType: application/json` and validated with zod.
 */
export class GeminiClient implements LLMClient {
  readonly provider = "gemini" as const;
  readonly model: string;

  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(input: { apiKey: string; model: string; baseUrl?: string }) {
    this.apiKey = input.apiKey;
    this.model = input.model.replace(/^models\//u, "");
    this.baseUrl = input.baseUrl ?? GEMINI_BASE_URL;
  }

  private headers(): HeadersInit {
    return {
      "x-goog-api-key": this.apiKey,
      "content-type": "application/json",
    };
  }

  private url(): string {
    return `${this.baseUrl}/models/${this.model}:generateContent`;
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

  private async post(body: unknown): Promise<string> {
    const response = await fetch(this.url(), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      let detail = "";
      try {
        const errorBody = await response.json();
        detail = JSON.stringify(errorBody);
      } catch {
        detail = await response.text();
      }
      throw new Error(`Gemini API error (${response.status}): ${detail}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> }
      }>
    };

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    if (!text) {
      throw new Error("Gemini returned no text content.");
    }
    return text;
  }

  async generateText(input: {
    messages: readonly LLMMessage[];
    temperature?: number;
    maxTokens?: number;
  }): Promise<LLMTextResult> {
    const { systemInstruction, contents } = this.mapMessages(input.messages);

    const text = await this.post({
      ...(systemInstruction ? { systemInstruction } : {}),
      contents,
      generationConfig: {
        temperature: input.temperature ?? 0.2,
        ...(input.maxTokens ? { maxOutputTokens: input.maxTokens } : {}),
      },
    });

    return { text, model: this.model, provider: "gemini" };
  }

  async generateJson<Output>(input: {
    messages: readonly LLMMessage[];
    schema: z.ZodSchema<Output>;
    temperature?: number;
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

    const text = await this.post({
      ...(systemInstruction ? { systemInstruction } : {}),
      contents,
      generationConfig: {
        temperature: input.temperature ?? 0.0,
        responseMimeType: "application/json",
      },
    });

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

    return { output: result.data, model: this.model, provider: "gemini" };
  }
}
