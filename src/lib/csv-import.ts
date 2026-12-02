import Papa from "papaparse";
import {
  buildCsvChunks,
  type CsvChunk,
  type CsvRowRecord,
} from "./csv-chunk";

export type CsvParseError = {
  rowIndex: number;
  message: string;
  excerpt?: string;
};

export type ImportProgress = {
  sentRows: number;
  totalRows: number;
  chunksTotal: number;
  chunksDone: number;
};

export type ImportResult = {
  totalRows: number;
  chunks: number;
  parseErrors: number;
};

type ParsedCsv = {
  headers: string[];
  rows: CsvRowRecord[];
  parseErrors: CsvParseError[];
};

const MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 500;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // fall through
  }
  return fallback;
}

function parseCsv(file: File, worker: boolean): Promise<ParsedCsv> {
  return new Promise((resolve, reject) => {
    Papa.parse<CsvRowRecord>(file, {
      header: true,
      skipEmptyLines: "greedy",
      worker,
      transformHeader: (header) => header.replace(/^\uFEFF/u, "").trim(),
      complete: (results) => {
        const rows = (results.data as CsvRowRecord[]).filter(
          (row): row is CsvRowRecord => Boolean(row) && typeof row === "object",
        );

        const parseErrors: CsvParseError[] = results.errors.map((error) => ({
          rowIndex: typeof error.row === "number" ? error.row : 0,
          message: error.message || "Could not parse row",
          excerpt: [error.type, error.code].filter(Boolean).join(": "),
        }));

        resolve({ headers: results.meta.fields ?? [], rows, parseErrors });
      },
      error: (error: Error) => reject(error),
    });
  });
}

/** `worker: true` keeps 30k-row parsing off the main thread; fall back if blocked. */
async function parseCsvFile(file: File): Promise<ParsedCsv> {
  try {
    return await parseCsv(file, true);
  } catch {
    return parseCsv(file, false);
  }
}

function isRetryable(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function postChunk(
  campaignId: string,
  chunk: CsvChunk,
  headers: string[],
  totalRows: number,
  parseErrors: readonly CsvParseError[],
): Promise<void> {
  const chunkErrors = parseErrors.filter(
    (error) =>
      error.rowIndex >= chunk.startRow &&
      error.rowIndex < chunk.startRow + chunk.rows.length,
  );

  for (let attempt = 1; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(`/api/campaigns/${campaignId}/import-chunk`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chunkIndex: chunk.chunkIndex,
          startRow: chunk.startRow,
          totalRows,
          headers: chunk.chunkIndex === 0 ? headers : undefined,
          rows: chunk.rows,
          parseErrors: chunkErrors.length > 0 ? chunkErrors : undefined,
        }),
      });
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw error;
      await delay(RETRY_BASE_MS * 2 ** (attempt - 1));
      continue;
    }

    if (response.ok) return;

    const message = await readApiError(
      response,
      `Import chunk ${chunk.chunkIndex + 1} failed (${response.status})`,
    );
    if (!isRetryable(response.status) || attempt >= MAX_ATTEMPTS) {
      throw new Error(message);
    }
    await delay(RETRY_BASE_MS * 2 ** (attempt - 1));
  }
}

async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index] as T);
    }
  });
  await Promise.all(runners);
}

/**
 * Parse the CSV in a worker, upload byte-bounded chunks (3 in flight) and ask
 * the server to start the campaign. Safe to call again after a failure: chunks
 * are idempotent and `/start` verifies completeness.
 */
export async function importCsvFile(input: {
  campaignId: string;
  file: File;
  onProgress?: (progress: ImportProgress) => void;
}): Promise<ImportResult> {
  const parsed = await parseCsvFile(input.file);
  const totalRows = parsed.rows.length;
  if (totalRows === 0) {
    throw new Error("The CSV has no data rows.");
  }

  const chunks = buildCsvChunks(parsed.rows);
  let sentRows = 0;
  let chunksDone = 0;

  const report = () =>
    input.onProgress?.({
      sentRows,
      totalRows,
      chunksTotal: chunks.length,
      chunksDone,
    });
  report();

  await runPool(chunks, 3, async (chunk) => {
    await postChunk(input.campaignId, chunk, parsed.headers, totalRows, parsed.parseErrors);
    sentRows += chunk.rows.length;
    chunksDone += 1;
    report();
  });

  const response = await fetch(`/api/campaigns/${input.campaignId}/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      filename: input.file.name,
      sizeBytes: input.file.size,
      totalRows,
    }),
  });

  if (!response.ok) {
    throw new Error(await readApiError(response, "Could not start the campaign"));
  }

  return { totalRows, chunks: chunks.length, parseErrors: parsed.parseErrors.length };
}
