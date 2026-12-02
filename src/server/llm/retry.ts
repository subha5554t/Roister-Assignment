/**
 * Retry helper for LLM calls.
 *
 * Free-tier Gemini endpoints answer 429 and 503 under load. Retrying the same
 * request with exponential backoff and jitter is the documented remedy, so
 * every provider call goes through this helper.
 *
 * The helper distinguishes two families of failure:
 *
 * - *Transient* (rate limit, overload, network): retry the same request with
 *   backoff.
 * - *Provider-level* (daily quota exhausted, model retired, bad key): do not
 *   retry the same endpoint - the caller has to fail over to another model
 *   or surface the error.
 */

/** The kind of failure a provider reported. */
export type LlmErrorKind =
  /** The daily/monthly quota for this model is exhausted - fail over. */
  | "quota"
  /** A short-lived rate limit - retry with backoff. */
  | "rate_limit"
  /** The provider is overloaded (503) - retry with backoff. */
  | "overloaded"
  /** The API key is missing, invalid or not allowed - fail over. */
  | "auth"
  /** The model does not exist or is not available to this key - fail over. */
  | "not_found"
  /** Anything else. */
  | "other";

/** An HTTP failure that carries the status code and a failure kind. */
export class LlmHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  readonly kind: LlmErrorKind;

  constructor(
    message: string,
    status: number,
    retryAfterMs: number | null = null,
    kind: LlmErrorKind = "other",
  ) {
    super(message);
    this.name = "LlmHttpError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.kind = kind;
  }
}

/** 429 (rate limit) and 5xx (server / overload) are worth retrying. */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status < 600);
}

/**
 * A failure that retrying cannot fix: the key, the model or the account is
 * the problem, not the request.
 */
export function isProviderFatal(error: unknown): boolean {
  if (!(error instanceof LlmHttpError)) return false;
  return error.kind === "quota" || error.kind === "auth" || error.kind === "not_found";
}

/** Classify an HTTP status into a failure kind. */
export function kindForStatus(status: number): LlmErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limit";
  if (status === 503) return "overloaded";
  return "other";
}

export type RetryOptions = {
  /** Total attempts, including the first one. */
  attempts?: number;
  /** First backoff delay; it doubles on every attempt. */
  baseDelayMs?: number;
  /** Upper bound for a single delay. */
  maxDelayMs?: number;
  /** Abort signal; an aborted run stops retrying immediately. */
  signal?: AbortSignal;
  /** Called before each retry so the caller can shrink its concurrency. */
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    }

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Parse a `Retry-After` header (seconds or an HTTP date). */
export function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;

  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);

  const date = Date.parse(header);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - Date.now());
}

/**
 * Read a response header defensively.
 *
 * Some test doubles and some proxies return a response without a `headers`
 * object; the header is then simply absent.
 */
export function readHeader(response: Response, name: string): string | null {
  const headers = response.headers as Headers | undefined;
  if (!headers || typeof headers.get !== "function") return null;
  return headers.get(name);
}

/**
 * Run `fn`, retrying transient failures with exponential backoff and jitter.
 *
 * The last error is rethrown so the caller can fall back (split the batch,
 * store an `error` verdict, ...).
 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 8_000;

  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;

      const retryable =
        error instanceof LlmHttpError
          ? isRetryableStatus(error.status) && error.kind !== "quota"
          : // Network errors (fetch failed, timeouts) are retryable too.
            error instanceof Error &&
            (error.name === "AbortError" || error.name === "TypeError");

      if (!retryable || attempt === attempts) throw error;

      const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jitter = Math.floor(Math.random() * Math.max(1, exponential / 4));
      const retryAfter =
        error instanceof LlmHttpError ? error.retryAfterMs : null;
      const delayMs = Math.min(maxDelayMs, Math.max(retryAfter ?? 0, exponential + jitter));

      options.onRetry?.(error, attempt, delayMs);
      await sleep(delayMs, options.signal);
    }
  }

  throw lastError;
}
