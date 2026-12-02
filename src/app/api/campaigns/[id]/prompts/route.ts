import { NextResponse } from "next/server";
import { z } from "zod";
import {
  jsonNoStore,
  notFoundError,
  serverError,
} from "@/lib/http";
import { getDb } from "@/server/db/client";
import {
  insertPrompt,
  getLatestPrompt,
  listPrompts,
  markPromptEdited,
  nextPromptVersion,
  upsertPromptsBatch,
} from "@/server/repos/prompts";
import { campaigns } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { buildLLMClient } from "@/server/llm/client";
import {
  batchGenerateCompanyPrompts,
  batchGenerateTitlePrompts,
} from "@/server/llm/prompt";
import type { Database } from "@/server/repos/campaigns";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const idSchema = z.uuid();

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const db = getDb();
    const campaign = await db.select().from(campaigns).where(eq(campaigns.id, id));
    if (campaign.length === 0) return notFoundError("Campaign not found");

    const prompts = await listPrompts(db, id);

    return jsonNoStore({
      campaignId: id,
      prompts,
    });
  } catch (error) {
    return serverError("Failed to load prompts", error);
  }
}

export async function POST(
  request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const db = getDb();
    const campaign = await db.select().from(campaigns).where(eq(campaigns.id, id));
    if (campaign.length === 0) return notFoundError("Campaign not found");

    const body = await request.json();
    const kind = z.enum(["company", "title"]).parse(body.kind);
    const icpText = body.icpText;
    const leads = body.leads; // array of { companyKey/titleKey, companyName/title }

    const client = buildLLMClient();

    let prompts: Array<{ version: number; content: string; source: "generated" }>;

    if (kind === "company") {
      const companyPrompts = await batchGenerateCompanyPrompts(icpText, leads, client);
      prompts = companyPrompts.map((p) => ({
        version: p.version,
        content: p.prompt,
        source: p.source as "generated",
      }));
    } else {
      const titlePrompts = await batchGenerateTitlePrompts(icpText, leads, client);
      prompts = titlePrompts.map((p) => ({
        version: p.version,
        content: p.prompt,
        source: p.source as "generated",
      }));
    }

    const baseVersion = (await nextPromptVersion(db, id, kind)) ?? 0;

    await upsertPromptsBatch(db, id, kind, prompts);

    const newPrompt = await getLatestPrompt(db, id, kind);

    return jsonNoStore({
      prompt: newPrompt,
      batchGenerated: prompts.length,
    });
  } catch (error) {
    return serverError("Failed to generate prompts", error);
  }
}

export async function PUT(
  request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return notFoundError("Campaign not found");

  try {
    const db = getDb();
    const body = await request.json();
    const { promptId } = body;

    if (!promptId) {
      return NextResponse.json(
        { error: "promptId is required" },
        { status: 400 }
      );
    }

    await markPromptEdited(db, promptId);

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return serverError("Failed to update prompt", error);
  }
}
