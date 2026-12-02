export type CsvRowRecord = Record<string, string>;

export type CsvChunk = {
  chunkIndex: number;
  startRow: number;
  rows: CsvRowRecord[];
  bytes: number;
};

export const DEFAULT_MAX_CHUNK_BYTES = 2_500_000;
export const DEFAULT_MAX_ROWS_PER_CHUNK = 2_000;

const ENCODER = new TextEncoder();

export function rowByteSize(row: CsvRowRecord): number {
  return ENCODER.encode(JSON.stringify(row)).length;
}

/**
 * Split parsed rows into byte-bounded chunks while preserving order. Chunk
 * boundaries are deterministic, so a retried import produces identical
 * `startRow` values and the server's (campaign_id, row_index) key stays
 * idempotent. A single row larger than the limit still gets its own chunk.
 */
export function buildCsvChunks(
  rows: readonly CsvRowRecord[],
  options: { maxBytes?: number; maxRows?: number } = {},
): CsvChunk[] {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_CHUNK_BYTES;
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS_PER_CHUNK;

  const chunks: CsvChunk[] = [];
  let current: CsvRowRecord[] = [];
  let bytes = 0;
  let startRow = 0;

  const flush = () => {
    if (current.length === 0) return;
    chunks.push({
      chunkIndex: chunks.length,
      startRow,
      rows: current,
      bytes,
    });
    startRow += current.length;
    current = [];
    bytes = 0;
  };

  for (const row of rows) {
    const size = rowByteSize(row);
    if (current.length > 0 && (bytes + size > maxBytes || current.length >= maxRows)) {
      flush();
    }
    current.push(row);
    bytes += size;
  }
  flush();

  return chunks;
}
