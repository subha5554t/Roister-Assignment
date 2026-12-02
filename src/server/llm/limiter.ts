/**
 * Adaptive concurrency limiter for LLM calls.
 *
 * Free-tier endpoints answer 429/503 when they are overloaded. The limiter
 * keeps the in-flight requests under a ceiling and *halves* that ceiling
 * whenever the provider pushes back; it recovers slowly once the provider is
 * healthy again.
 *
 * The limiter is module-level on purpose: every stage of the pipeline shares
 * it, so a burst of company-fit calls cannot starve the title-fit calls.
 */

export class AdaptiveLimiter {
  private limit: number;
  private readonly maxLimit: number;
  private readonly minLimit: number;
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(options: { limit: number; minLimit?: number }) {
    this.limit = Math.max(1, options.limit);
    this.maxLimit = this.limit;
    this.minLimit = Math.max(1, options.minLimit ?? 1);
  }

  /** Current ceiling. */
  get capacity(): number {
    return this.limit;
  }

  /** Requests currently in flight. */
  get inFlight(): number {
    return this.active;
  }

  /** Halve the ceiling after a rate-limit or overload response. */
  penalize(): void {
    this.limit = Math.max(this.minLimit, Math.floor(this.limit / 2));
  }

  /** Restore one slot after a healthy stretch. */
  reward(): void {
    if (this.limit < this.maxLimit) this.limit += 1;
  }

  /** Run `fn` once a slot is free. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.active -= 1;
    const next = this.queue.shift();
    if (next) next();
  }
}

/** The shared limiter used by the fit stages. */
let shared: AdaptiveLimiter | null = null;
let sharedLimit = 0;

/** Get (or create) the shared limiter for a given ceiling. */
export function getLimiter(limit: number): AdaptiveLimiter {
  if (!shared || sharedLimit !== limit) {
    shared = new AdaptiveLimiter({ limit });
    sharedLimit = limit;
  }
  return shared;
}

/** Reset the shared limiter (tests). */
export function resetLimiter(): void {
  shared = null;
  sharedLimit = 0;
}
