import { NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { jsonNoStore, notFoundError, serverError, validationError } from "@/lib/http";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { prompts } from "@/server/db/schema";
import { buildLLMClient } from "@/server/llm/client";
import { generatePrompts } from "@/server/llm/prompt-templates";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const idSchema = z.uuid();

const promptKindSchema = z.enum(["company", "title"]);

const generateBodySchema = z.object({
  kind: promptKindSchema,
});

const editBodySchema = z.object({
  kind: promptKindSchema,
  content: z.string().trim().min(1).max(20_000),
});

/**
 * The prompts of a campaign.
 *
 * A campaign has exactly two reusable instructions: one for company fit and
 * one for title fit. Both are generated from the ICP and can be edited by the
 * user; every edit creates a new version so the history stays auditable and
 * the fit cache stays keyed by the version that produced it.
 */
export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const db = getDb();
    const campaign = await getCampaign(db, id);
    if (!campaign) return notFoundError("Campaign not found");

    const rows = await db
      .select({
        id: prompts.id,
        kind: prompts.kind,
        version: prompts.version,
        content: prompts.content,
        source: prompts.source,
        createdAt: prompts.createdAt,
      })
      .from(prompts)
      .where(eq(prompts.campaignId, id))
      .orderBy(desc(prompts.version));

    return jsonNoStore({ campaignId: id, prompts: rows });
  } catch (error) {
    return serverError("Failed to load prompts", error);
  }
}

/**
 * Regenerate the prompts from the ICP and store the requested kind as a new
 * version.
 *
 * The generator always produces both prompts in one call, so the two kinds
 * always describe the same ICP.
 */
export async function POST(
  request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const parsed = generateBodySchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  try {
    const db = getDb();
    const campaign = await getCampaign(db, id);
    if (!campaign) return notFoundError("Campaign not found");

    const client = buildLLMClient();
    const generated = await generatePrompts(campaign.icpText ?? "", client);
    const content =
      parsed.data.kind === "company"
        ? generated.company_fit_prompt
        : generated.title_fit_prompt;

    const [latest] = await db
      .select({ version: prompts.version })
      .from(prompts)
      .where(and(eq(prompts.campaignId, id), eq(prompts.kind, parsed.data.kind)))
      .orderBy(desc(prompts.version))
      .limit(1);

    const version = (latest?.version ?? 0) + 1;

    await db
      .insert(prompts)
      .values({
        campaignId: id,
        kind: parsed.data.kind,
        version,
        content,
        source: "generated",
      })
      .onConflictDoUpdate({
        target: [prompts.campaignId, prompts.kind, prompts.version],
        set: { content, source: "generated" },
      });

    return jsonNoStore({ kind: parsed.data.kind, version, content });
  } catch (error) {
    return serverError("Failed to generate prompt", error);
  }
}

/**
 * Save an edited prompt as a new version.
 *
 * The fit results are cached per prompt version, so editing a prompt
 * invalidates the cache for that kind without touching the other kind.
 */
export async function PUT(
  request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const parsed = editBodySchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  try {
    const db = getDb();
    const campaign = await getCampaign(db, id);
    if (!campaign) return notFoundError("Campaign not found");

    const [latest] = await db
      .select({ version: prompts.version })
      .from(prompts)
      .where(and(eq(prompts.campaignId, id), eq(prompts.kind, parsed.data.kind)))
      .orderBy(desc(prompts.version))
      .limit(1);

    const version = (latest?.version ?? 0) + 1;

    await db
      .insert(prompts)
      .values({
        campaignId: id,
        kind: parsed.data.kind,
        version,
        content: parsed.data.content,
        source: "edited",
      })
      .onConflictDoUpdate({
        target: [prompts.campaignId, prompts.kind, prompts.version],
        set: { content: parsed.data.content, source: "edited" },
      });

    return jsonNoStore({ kind: parsed.data.kind, version, content: parsed.data.content });
  } catch (error) {
    return serverError("Failed to save prompt", error);
  }
}
