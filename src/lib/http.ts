import { NextResponse } from "next/server";
import type { ZodError } from "zod";

export type ApiIssue = {
  path: string;
  message: string;
};

/** JSON endpoints never accept more than this; the dashboard payloads are tiny. */
export const MAX_JSON_BODY_BYTES = 64 * 1024;

/** Standard 400 response for zod validation failures. */
export function validationError(error: ZodError): NextResponse {
  return NextResponse.json(
    {
      error: "Invalid request",
      issues: error.issues.map<ApiIssue>((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    },
    { status: 400 },
  );
}

export function notFoundError(message = "Not found"): NextResponse {
  return NextResponse.json({ error: message }, { status: 404 });
}

/** Logs the cause server-side and returns an opaque message to the client. */
export function serverError(message: string, error: unknown): NextResponse {
  console.error(message, error);
  return NextResponse.json({ error: message }, { status: 500 });
}

/** JSON responses carry live campaign data and must never be cached. */
export function jsonNoStore(body: unknown, init?: ResponseInit): NextResponse {
  const headers = new Headers(init?.headers);
  headers.set("cache-control", "no-store");
  return NextResponse.json(body, { ...init, headers });
}

/**
 * Rejects requests that are not JSON or that exceed the body cap before the
 * whole payload is buffered. Returns `null` when the request is acceptable.
 */
export function rejectUnsupportedBody(request: Request): NextResponse | null {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    return NextResponse.json(
      { error: "Content-Type must be application/json" },
      { status: 415 },
    );
  }

  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) {
    return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  }

  return null;
}

/** Reads a JSON body, returning `undefined` for an empty/invalid body. */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/**
 * Provider/DB error strings can contain URLs or prompt fragments. Clients only
 * ever see a short, single-line summary; full detail stays in the server log.
 */
export function publicErrorMessage(error: string | null | undefined): string | null {
  if (!error) return null;
  const line = error.split(/\r?\n/u)[0]?.trim() ?? "";
  if (!line) return null;
  return line.length > 200 ? `${line.slice(0, 197)}…` : line;
}
