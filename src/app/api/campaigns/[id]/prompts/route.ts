import { NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { jsonNoStore, notFoundError, serverError, validationError } from "@/lib/http";
import { getDb } from "@/server/db/client";
import { getCampaign } from "@/server/repos/campaigns";
import { createPromptVersion } from "@/server/repos/prompts";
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

    // The versions the campaign is actually scored with. A prompt that was
    // edited or regenerated is stored but not in use until the campaign is
    // re-run with it.
    return jsonNoStore({
      campaignId: id,
      prompts: rows,
      inUse: {
        company: campaign.companyPromptVersion ?? null,
        title: campaign.titlePromptVersion ?? null,
      },
    });
  } catch (error) {
    return serverError("Failed to load prompts", error);
  }
}

/**
 * Regenerate the prompts from the ICP.
 *
 * The generator always produces both prompts in one call, so the two kinds
 * always describe the same ICP. Both are stored as new versions; the campaign
 * keeps using the versions it was scored with until it is re-run.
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

    const company = await createPromptVersion(db, {
      campaignId: id,
      kind: "company",
      content: generated.company_fit_prompt,
      source: "generated",
    });
    const title = await createPromptVersion(db, {
      campaignId: id,
      kind: "title",
      content: generated.title_fit_prompt,
      source: "generated",
    });

    const requested =
      parsed.data.kind === "company"
        ? { kind: "company", version: company.version, content: company.content }
        : { kind: "title", version: title.version, content: title.content };

    return jsonNoStore({
      ...requested,
      versions: { company: company.version, title: title.version },
    });
  } catch (error) {
    return serverError("Failed to generate prompt", error);
  }
}

/**
 * Save an edited prompt as a new version.
 *
 * The fit results are cached per prompt version, so editing a prompt
 * invalidates the cache for that kind without touching the other kind. The
 * version number is allocated under a row lock, so two concurrent saves cannot
 * overwrite each other.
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

    const created = await createPromptVersion(db, {
      campaignId: id,
      kind: parsed.data.kind,
      content: parsed.data.content,
      source: "edited",
    });

    return jsonNoStore({
      kind: created.kind,
      version: created.version,
      content: created.content,
    });
  } catch (error) {
    return serverError("Failed to save prompt", error);
  }
}
