/**
 * Token bucket for one in-memory limit. Tokens refill continuously at one
 * per `refillIntervalMs`, up to `capacity`; starting full, so a burst of
 * `capacity` events passes at once. Lazy: no timers, the bucket catches up
 * from `now` on each `take()`.
 *
 * Credit is kept in whole milliseconds (one token costs `refillIntervalMs`
 * of credit) so integer time differences do not lose or gain a millisecond
 * to floating-point rounding. Time is monotonic (`performance.now()` by
 * default), so system clock adjustments do not add credit or change the wait.
 */
export interface TokenBucketOptions {
  readonly capacity: number;
  readonly refillIntervalMs: number;
}

export type TokenBucketResult =
  { allowed: true } | { allowed: false; retryAfterMs: number };

/** Monotonic time in whole milliseconds; `performance.now()` can be fractional. */
export function monotonicNowMs(): number {
  return Math.floor(performance.now());
}

export class TokenBucket {
  /** Credit left, in milliseconds; one token costs `refillIntervalMs`. */
  private creditMs: number;
  private updatedAt: number;

  constructor(
    private readonly options: TokenBucketOptions,
    now = monotonicNowMs(),
  ) {
    if (!Number.isInteger(options.capacity) || options.capacity < 1) {
      throw new Error('Token bucket capacity must be a positive integer');
    }
    if (
      !Number.isInteger(options.refillIntervalMs) ||
      options.refillIntervalMs < 1
    ) {
      throw new Error(
        'Token bucket refill interval must be a positive integer',
      );
    }
    this.creditMs = options.capacity * options.refillIntervalMs;
    this.updatedAt = now;
  }

  take(now = monotonicNowMs()): TokenBucketResult {
    if (now > this.updatedAt) {
      const maxCreditMs = this.options.capacity * this.options.refillIntervalMs;
      this.creditMs = Math.min(
        maxCreditMs,
        this.creditMs + (now - this.updatedAt),
      );
      this.updatedAt = now;
    }
    if (this.creditMs >= this.options.refillIntervalMs) {
      this.creditMs -= this.options.refillIntervalMs;
      return { allowed: true };
    }
    return {
      allowed: false,
      retryAfterMs:
        Math.max(0, this.updatedAt - now) +
        this.options.refillIntervalMs -
        this.creditMs,
    };
  }

  /** Whether all `capacity` tokens are already available at `now`. */
  isFull(now = monotonicNowMs()): boolean {
    const maxCreditMs = this.options.capacity * this.options.refillIntervalMs;
    return this.creditMs + Math.max(0, now - this.updatedAt) >= maxCreditMs;
  }
}

/** `message:send`: 10 messages in a burst, then 1 per second, per socket. */
export const MESSAGE_SEND_RATE_LIMIT: TokenBucketOptions = {
  capacity: 10,
  refillIntervalMs: 1_000,
};

/** `typing:set`: 2 events in a burst, then 1 per 2 seconds, per socket and conversation. */
export const TYPING_RATE_LIMIT: TokenBucketOptions = {
  capacity: 2,
  refillIntervalMs: 2_000,
};

/**
 * Upper bound on conversation buckets kept for one socket. A client can send
 * any UUID as `conversationId`, so without a cap it could grow the map until
 * disconnect. Fully refilled buckets are evicted to make room; events for new
 * conversations beyond the cap are dropped.
 */
export const MAX_TYPING_BUCKETS_PER_SOCKET = 100;
