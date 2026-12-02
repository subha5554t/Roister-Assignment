import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { campaigns } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const idSchema = z.uuid();

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "Invalid campaign ID" }, { status: 400 });

  try {
    const db = getDb();

    // Acquire lease: only one tick may run at a time per campaign.
    const [campaign] = await db
      .update(campaigns)
      .set({ leaseOwner: "worker" })
      .where(eq(campaigns.id, id))
      .returning();

    if (!campaign) {
      return NextResponse.json({ success: false, details: "Another tick is running or campaign not found." });
    }

    // Basic status check tick - just return current state.
    return NextResponse.json({ success: true, id: campaign.id, status: campaign.status, stage: campaign.stage });
  } catch (error) {
    return NextResponse.json({ error: "Tick failed", details: (error as Error).message }, { status: 500 });
  }
}

export async function POST(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  return GET(_request, { params });
}
