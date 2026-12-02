import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import {
  jsonNoStore,
  serverError,
  validationError,
} from "@/lib/http";
import { getDb } from "@/server/db/client";
import { extractIcpText } from "@/server/icp";
import {
  createCampaignWithIcp,
  listCampaignSummaries,
} from "@/server/repos/campaigns";

export const dynamic = "force-dynamic";

const createCampaignSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Campaign name is required")
    .max(120, "Campaign name must be 120 characters or fewer"),
});

/** The PDF is capped by MAX_ICP_BYTES; multipart overhead is small. */
const MULTIPART_SLACK_BYTES = 1024 * 1024;

function isPdfMagic(bytes: Uint8Array): boolean {
  const magic = "%PDF-";
  if (bytes.length < magic.length) return false;
  return magic.split("").every((char, index) => bytes[index] === char.charCodeAt(0));
}

export async function GET(): Promise<NextResponse> {
  try {
    const campaigns = await listCampaignSummaries(getDb());
    return jsonNoStore({ campaigns });
  } catch (error) {
    return serverError("Failed to load campaigns", error);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const env = getEnv();

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("multipart/form-data")) {
    return NextResponse.json(
      { error: "Content-Type must be multipart/form-data" },
      { status: 415 },
    );
  }

  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > env.MAX_ICP_BYTES + MULTIPART_SLACK_BYTES) {
    return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid multipart form data" },
      { status: 400 },
    );
  }

  const nameValue = form.get("name");
  if (typeof nameValue !== "string") {
    return NextResponse.json(
      {
        error: "Invalid request",
        issues: [{ path: "name", message: "Campaign name is required" }],
      },
      { status: 400 },
    );
  }

  const parsedName = createCampaignSchema.safeParse({ name: nameValue });
  if (!parsedName.success) return validationError(parsedName.error);

  const icp = form.get("icp");
  if (!(icp instanceof File) || icp.size === 0) {
    return NextResponse.json(
      {
        error: "Invalid request",
        issues: [{ path: "icp", message: "An ICP PDF is required" }],
      },
      { status: 400 },
    );
  }

  if (icp.size > env.MAX_ICP_BYTES) {
    return NextResponse.json(
      {
        error: `ICP PDF must be ${Math.floor(env.MAX_ICP_BYTES / (1024 * 1024))} MB or smaller`,
      },
      { status: 413 },
    );
  }

  if (icp.type && icp.type.toLowerCase() !== "application/pdf") {
    return NextResponse.json({ error: "ICP must be a PDF file" }, { status: 415 });
  }

  const bytes = new Uint8Array(await icp.arrayBuffer());
  if (!isPdfMagic(bytes)) {
    return NextResponse.json({ error: "ICP must be a PDF file" }, { status: 415 });
  }

  let extracted: Awaited<ReturnType<typeof extractIcpText>>;
  try {
    extracted = await extractIcpText(bytes);
  } catch (error) {
    if (error instanceof Error && error.name === "IcpTextTooShortError") {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    console.error("Failed to extract ICP text", error);
    return NextResponse.json(
      { error: "Could not read text from the ICP PDF. Upload a text-based PDF." },
      { status: 422 },
    );
  }

  try {
    const campaign = await createCampaignWithIcp(getDb(), {
      name: parsedName.data.name,
      icpText: extracted.text,
      icpPages: extracted.pages,
      icpFile: {
        filename: icp.name,
        sizeBytes: icp.size,
        bytes: Buffer.from(bytes),
      },
    });

    return jsonNoStore(
      {
        campaign: {
          id: campaign.id,
          name: campaign.name,
          status: campaign.status,
          stage: campaign.stage,
          leads: campaign.stats.imported ?? campaign.totalRows,
          createdAt: campaign.createdAt,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return serverError("Failed to create campaign", error);
  }
}
