import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import {
  jsonNoStore,
  readJsonBody,
  rejectUnsupportedBody,
  serverError,
  validationError,
} from "@/lib/http";
import { pipelineSettingsSchema } from "@/lib/pipeline-settings";
import { getDb } from "@/server/db/client";
import {
  getPipelineSettings,
  savePipelineSettings,
} from "@/server/repos/settings";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  try {
    const env = getEnv();
    const settings = await getPipelineSettings(getDb());

    return jsonNoStore({
      provider: env.LLM_PROVIDER,
      model: env.LLM_MODEL ?? (env.LLM_PROVIDER === "mock" ? "mock" : "not configured"),
      settings,
      limits: {
        maxCsvRows: env.MAX_CSV_ROWS,
        maxIcpBytes: env.MAX_ICP_BYTES,
      },
    });
  } catch (error) {
    return serverError("Failed to load settings", error);
  }
}

export async function PUT(request: Request): Promise<NextResponse> {
  const unsupported = rejectUnsupportedBody(request);
  if (unsupported) return unsupported;

  const body = await readJsonBody(request);
  if (body === undefined) {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  const parsed = pipelineSettingsSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  try {
    const settings = await savePipelineSettings(getDb(), parsed.data);
    return jsonNoStore({ settings });
  } catch (error) {
    return serverError("Failed to save settings", error);
  }
}
