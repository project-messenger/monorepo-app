import {
  MESSAGE_SEND_RATE_LIMIT,
  TYPING_RATE_LIMIT,
  TokenBucket,
} from './socket-rate-limit.js';

describe('TokenBucket', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-29T12:00:00Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows a full burst, then refuses with the wait until one token refills', () => {
    const bucket = new TokenBucket({
      capacity: 3,
      refillIntervalMs: 1_000,
    });

    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([
      { allowed: true },
      { allowed: true },
      { allowed: true },
    ]);
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 1_000 });

    vi.advanceTimersByTime(500);
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 500 });

    vi.advanceTimersByTime(500);
    expect(bucket.take()).toEqual({ allowed: true });
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 1_000 });
  });

  it('refills at the configured interval and never exceeds capacity', () => {
    const bucket = new TokenBucket({
      capacity: 2,
      refillIntervalMs: 2_000,
    });

    expect(bucket.take()).toEqual({ allowed: true });
    expect(bucket.take()).toEqual({ allowed: true });
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 2_000 });

    // Waiting much longer than the bucket's size only restores the capacity.
    vi.advanceTimersByTime(10_000);
    expect([bucket.take(), bucket.take()]).toEqual([
      { allowed: true },
      { allowed: true },
    ]);
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 2_000 });
  });

  it('returns a positive whole number of milliseconds to wait', () => {
    const bucket = new TokenBucket({
      capacity: 1,
      refillIntervalMs: 2_000,
    });
    bucket.take();

    vi.advanceTimersByTime(1_999);
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 1 });
  });

  it('truncates fractional monotonic time to whole milliseconds', () => {
    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(1_000.75);
    const bucket = new TokenBucket({ capacity: 1, refillIntervalMs: 1_000 });
    expect(bucket.take()).toEqual({ allowed: true });

    nowSpy.mockReturnValue(1_200.25);
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 800 });
    nowSpy.mockRestore();
  });

  it('uses monotonic time by default so a system clock rollback does not change the wait', () => {
    const bucket = new TokenBucket({ capacity: 1, refillIntervalMs: 1_000 });
    expect(bucket.take()).toEqual({ allowed: true });

    vi.setSystemTime(new Date('2026-12-29T11:59:59Z'));
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 1_000 });

    vi.setSystemTime(new Date('2026-12-29T12:00:10Z'));
    expect(bucket.take()).toEqual({ allowed: false, retryAfterMs: 1_000 });

    vi.advanceTimersByTime(1_000);
    expect(bucket.take()).toEqual({ allowed: true });
  });

  it('ignores a clock that moved backwards and includes the catch-up wait in retryAfterMs', () => {
    const bucket = new TokenBucket(
      { capacity: 1, refillIntervalMs: 1_000 },
      1_000,
    );
    expect(bucket.take(1_000)).toEqual({ allowed: true });
    // 100 ms until the stored timestamp plus 1000 ms for the next token.
    expect(bucket.take(900)).toEqual({ allowed: false, retryAfterMs: 1_100 });
    expect(bucket.take(1_999)).toEqual({ allowed: false, retryAfterMs: 1 });
    expect(bucket.take(2_000)).toEqual({ allowed: true });
  });

  it('reports whether all tokens are available at the given time', () => {
    const bucket = new TokenBucket(
      { capacity: 2, refillIntervalMs: 1_000 },
      10_000,
    );
    expect(bucket.isFull(10_000)).toBe(true);
    bucket.take(10_000);
    expect(bucket.isFull(10_000)).toBe(false);
    expect(bucket.isFull(9_000)).toBe(false);
    expect(bucket.isFull(10_999)).toBe(false);
    expect(bucket.isFull(11_000)).toBe(true);
  });

  it('defines the agreed limits for message:send and typing:set', () => {
    expect(MESSAGE_SEND_RATE_LIMIT).toEqual({
      capacity: 10,
      refillIntervalMs: 1_000,
    });
    expect(TYPING_RATE_LIMIT).toEqual({
      capacity: 2,
      refillIntervalMs: 2_000,
    });
  });
});
