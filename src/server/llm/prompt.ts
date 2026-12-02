import { z } from "zod";
import type { LLMClient, LLMMessage, LLMJsonResult } from "./types";
import { buildLLMClient } from "./client";
import { getEnv } from "@/lib/env";

/** Schema for a company-fit prompt. */
const companyPromptSchema = z.object({
  version: z.number().int().min(1),
  prompt: z.string().min(1),
  source: z.enum(["generated", "edited"]).default("generated"),
});

/** Schema for a title-fit prompt. */
const titlePromptSchema = z.object({
  version: z.number().int().min(1),
  prompt: z.string().min(1),
  source: z.enum(["generated", "edited"]).default("generated"),
});

/** Zod-validated return types. */
export type CompanyPrompt = z.infer<typeof companyPromptSchema>;
export type TitlePrompt = z.infer<typeof titlePromptSchema>;

/** Generate a company-fit prompt using Gemini, batched by company batch size. */
export async function generateCompanyPrompt(
  icpText: string,
  companyKey: string,
  companyName: string,
  client: ReturnType<typeof buildLLMClient>,
): Promise<CompanyPrompt> {
  const env = getEnv();

  const messages: LLMMessage[] = [
    {
      role: "system",
      content:
        "You are a marketing strategist. Given the ICP (Ideal Customer Profile) text below and a company key (domain label or account ID), write a concise company-fit prompt that a human reviewer can evaluate. Keep it under 300 words. Output valid JSON only with keys: version (integer), prompt (string), source (always \"generated\").",
    },
    {
      role: "user",
      content: `ICP:\n${icpText}\n\nCompany key: ${companyKey}\nCompany name: ${companyName}`,
    },
  ];

  const result = await client.generateJson({
    messages,
    schema: companyPromptSchema,
    temperature: 0.2,
  });

  return result.output;
}

/** Generate a title-fit prompt using Gemini, batched by title batch size. */
export async function generateTitlePrompt(
  icpText: string,
  titleKey: string,
  title: string,
  client: ReturnType<typeof buildLLMClient>,
): Promise<TitlePrompt> {
  const env = getEnv();

  const messages: LLMMessage[] = [
    {
      role: "system",
      content:
        "You are a hiring marketing strategist. Given the ICP (Ideal Customer Profile) text below and a title key (normalized title), write a concise title-fit prompt that a human reviewer can evaluate. Keep it under 300 words. Output valid JSON only with keys: version (integer), prompt (string), source (always \"generated\").",
    },
    {
      role: "user",
      content: `ICP:\n${icpText}\n\nTitle key: ${titleKey}\nTitle: ${title}`,
    },
  ];

  const result = await client.generateJson({
    messages,
    schema: titlePromptSchema,
    temperature: 0.2,
  });

  return result.output;
}

/** Batch-generate company-fit prompts for a set of leads.
 *  Uses the shared LLM client with concurrency control from env.LLM_CONCURRENCY.
 */
export async function batchGenerateCompanyPrompts(
  icpText: string,
  leads: Array<{ companyKey: string; companyName: string }>,
  client?: ReturnType<typeof buildLLMClient>,
): Promise<CompanyPrompt[]> {
  const effectiveClient = client ?? buildLLMClient();
  const concurrency = Number(getEnv().LLM_CONCURRENCY) || 6;
  const batchSize = Number(getEnv().LLM_COMPANY_BATCH_SIZE) || 20;

  const results: CompanyPrompt[] = [];
  let idx = 0;

  const runPool = async (items: readonly typeof leads[number][]) => {
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (idx < items.length) {
        const lead = items[idx];
        idx += 1;
        try {
          const prompt = await generateCompanyPrompt(icpText, lead.companyKey, lead.companyName, effectiveClient);
          results.push(prompt);
        } catch (error) {
          // If a single lead fails, push a fallback and continue.
          results.push({
            version: 1,
            prompt: `Company fit prompt for ${lead.companyName} — generation failed: ${(error as Error).message}`,
            source: "generated",
          });
        }
      }
    });
    await Promise.all(runners);
  };

  // Process in bounded batches so we don't spawn unlimited coroutines.
  for (let i = 0; i < leads.length; i += batchSize) {
    const batch = leads.slice(i, i + batchSize);
    await runPool(batch);
  }

  return results;
}

/** Batch-generate title-fit prompts for a set of leads. */
export async function batchGenerateTitlePrompts(
  icpText: string,
  leads: Array<{ titleKey: string; title: string }>,
  client?: ReturnType<typeof buildLLMClient>,
): Promise<TitlePrompt[]> {
  const effectiveClient = client ?? buildLLMClient();
  const concurrency = Number(getEnv().LLM_CONCURRENCY) || 6;
  const batchSize = Number(getEnv().LLM_TITLE_BATCH_SIZE) || 40;

  const results: TitlePrompt[] = [];
  let idx = 0;

  const runPool = async (items: readonly typeof leads[number][]) => {
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (idx < items.length) {
        const lead = items[idx];
        idx += 1;
        try {
          const prompt = await generateTitlePrompt(icpText, lead.titleKey, lead.title, effectiveClient);
          results.push(prompt);
        } catch (error) {
          results.push({
            version: 1,
            prompt: `Title fit prompt for ${lead.title} — generation failed: ${(error as Error).message}`,
            source: "generated",
          });
        }
      }
    });
    await Promise.all(runners);
  };

  for (let i = 0; i < leads.length; i += batchSize) {
    const batch = leads.slice(i, i + batchSize);
    await runPool(batch);
  }

  return results;
}
