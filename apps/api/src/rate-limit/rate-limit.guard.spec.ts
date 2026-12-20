import {
  type ExecutionContext,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { describe, expect, it, vi } from 'vitest';
import { RATE_LIMIT_HEADERS } from './rate-limit.headers.js';
import { RateLimitGuard } from './rate-limit.guard.js';
import type { RateLimitPolicyName } from './rate-limit.policies.js';
import type { RateLimitSettings } from './rate-limit.settings.js';
import {
  ipEmailTracker,
  normalizeClientIp,
  rateLimitKey,
} from './rate-limit.trackers.js';
import {
  FAIL_OPEN_RECORD,
  type RateLimitStorageRecord,
} from './redis-throttler.storage.js';

const IP = '203.0.113.10';
const EMAIL = 'ann@example.test';
const NAMESPACE = 'guard-spec';

interface FakeRequest {
  ip?: string;
  body?: unknown;
}

interface FakeResponse {
  headers: Record<string, string>;
  setHeader(name: string, value: string): void;
}

function makeResponse(): FakeResponse {
  const headers: Record<string, string> = {};
  return {
    headers,
    setHeader(name, value) {
      headers[name] = value;
    },
  };
}

function makeContext(
  request: FakeRequest,
  response: FakeResponse,
): ExecutionContext {
  class DummyController {}
  return {
    getHandler: () => DummyController,
    getClass: () => DummyController,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

function makeGuard(
  policy: RateLimitPolicyName | undefined,
  options: {
    enabled?: boolean;
    namespace?: string;
    increment?: ThrottlerStorage['increment'];
  } = {},
) {
  const reflector = {
    getAllAndOverride: vi.fn(() => policy),
  } as unknown as Reflector;
  const settings: RateLimitSettings = {
    enabled: options.enabled ?? true,
    namespace: options.namespace ?? NAMESPACE,
  };
  const increment = vi.fn(
    options.increment ??
      (async (): Promise<RateLimitStorageRecord> => record(1, 100)),
  );
  const storage = { increment } as unknown as ThrottlerStorage;
  const guard = new RateLimitGuard(reflector, settings, storage);
  return { guard, increment };
}

function record(
  totalHits: number,
  limit: number,
  timeToExpire = 900,
): RateLimitStorageRecord {
  const isBlocked = totalHits > limit;
  return {
    totalHits,
    timeToExpire,
    isBlocked,
    timeToBlockExpire: isBlocked ? timeToExpire : 0,
  };
}

function key(
  policy: RateLimitPolicyName,
  kind: 'ip' | 'email',
  tracker: string,
  ip = IP,
) {
  const value =
    kind === 'email' ? ipEmailTracker(normalizeClientIp(ip), tracker) : tracker;
  return rateLimitKey(NAMESPACE, policy, kind, value);
}

async function catchHttpException(
  promise: Promise<unknown>,
): Promise<HttpException> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) return error;
    throw error;
  }
  throw new Error('Expected HttpException');
}

describe('RateLimitGuard', () => {
  it('passes routes without a rate-limit policy and touches no storage', async () => {
    const { guard, increment } = makeGuard(undefined);
    const response = makeResponse();

    await expect(
      guard.canActivate(makeContext({ ip: IP }, response)),
    ).resolves.toBe(true);
    expect(increment).not.toHaveBeenCalled();
    expect(response.headers).toEqual({});
  });

  it('does nothing when rate limiting is disabled', async () => {
    const { guard, increment } = makeGuard('login', { enabled: false });
    const response = makeResponse();

    await expect(
      guard.canActivate(
        makeContext({ ip: IP, body: { email: EMAIL } }, response),
      ),
    ).resolves.toBe(true);
    expect(increment).not.toHaveBeenCalled();
    expect(response.headers).toEqual({});
  });

  it('counts IP and normalized email and sends the closest limit headers', async () => {
    const { guard, increment } = makeGuard('login', {
      increment: async (storageKey, _ttl, limit) => {
        if (storageKey.includes(':email:')) return record(1, limit, 850);
        return record(1, limit, 900);
      },
    });
    const response = makeResponse();

    await expect(
      guard.canActivate(
        makeContext(
          { ip: IP, body: { email: '  Ann@Example.TEST ' } },
          response,
        ),
      ),
    ).resolves.toBe(true);

    expect(increment).toHaveBeenCalledTimes(2);
    expect(increment).toHaveBeenNthCalledWith(
      1,
      key('login', 'ip', normalizeClientIp(IP)),
      900_000,
      30,
      900_000,
      'login',
    );
    expect(increment).toHaveBeenNthCalledWith(
      2,
      key('login', 'email', EMAIL),
      900_000,
      10,
      900_000,
      'login',
    );
    expect(response.headers).toEqual({
      [RATE_LIMIT_HEADERS.limit]: '10',
      [RATE_LIMIT_HEADERS.remaining]: '9',
      [RATE_LIMIT_HEADERS.reset]: '850',
    });
  });

  it('hashes trackers in Redis keys', async () => {
    const { guard, increment } = makeGuard('login');
    const response = makeResponse();

    await guard.canActivate(
      makeContext({ ip: IP, body: { email: EMAIL } }, response),
    );

    for (const call of increment.mock.calls) {
      const storageKey = String(call[0]);
      expect(storageKey).not.toContain(IP);
      expect(storageKey).not.toContain(EMAIL);
    }
  });

  it('separates the IP-and-email counter for another IP with the same email', async () => {
    const { guard, increment } = makeGuard('register');
    const response = makeResponse();
    const otherIp = '198.51.100.20';

    await guard.canActivate(
      makeContext({ ip: otherIp, body: { email: EMAIL } }, response),
    );

    expect(increment).toHaveBeenNthCalledWith(
      2,
      key('register', 'email', EMAIL, otherIp),
      3_600_000,
      3,
      3_600_000,
      'register',
    );
    expect(key('register', 'email', EMAIL, otherIp)).not.toBe(
      key('register', 'email', EMAIL, IP),
    );
  });

  it('counts only the IP when the email is missing or invalid', async () => {
    for (const body of [{}, { email: 'not-an-email' }, { email: 42 }, null]) {
      const { guard, increment } = makeGuard('login');
      const response = makeResponse();

      await expect(
        guard.canActivate(makeContext({ ip: IP, body }, response)),
      ).resolves.toBe(true);
      expect(increment).toHaveBeenCalledOnce();
      expect(increment).toHaveBeenCalledWith(
        key('login', 'ip', normalizeClientIp(IP)),
        900_000,
        30,
        900_000,
        'login',
      );
      expect(response.headers[RATE_LIMIT_HEADERS.limit]).toBe('30');
      expect(response.headers[RATE_LIMIT_HEADERS.remaining]).toBe('29');
    }
  });

  it('counts only the IP for policies without an email counter', async () => {
    const { guard, increment } = makeGuard('reset-password');
    const response = makeResponse();

    await expect(
      guard.canActivate(
        makeContext({ ip: IP, body: { email: EMAIL } }, response),
      ),
    ).resolves.toBe(true);
    expect(increment).toHaveBeenCalledOnce();
    expect(increment).toHaveBeenCalledWith(
      key('reset-password', 'ip', normalizeClientIp(IP)),
      900_000,
      10,
      900_000,
      'reset-password',
    );
  });

  it('allows the request on the exact limit with zero remaining', async () => {
    const { guard } = makeGuard('verify-email-resend', {
      increment: async (_storageKey, _ttl, limit) => record(limit, limit, 600),
    });
    const response = makeResponse();

    await expect(
      guard.canActivate(makeContext({ ip: IP }, response)),
    ).resolves.toBe(true);
    expect(response.headers).toEqual({
      [RATE_LIMIT_HEADERS.limit]: '10',
      [RATE_LIMIT_HEADERS.remaining]: '0',
      [RATE_LIMIT_HEADERS.reset]: '600',
    });
  });

  it('answers 429 with Retry-After and headers of the blocking email counter', async () => {
    const { guard, increment } = makeGuard('login', {
      increment: async (storageKey, _ttl, limit) =>
        storageKey.includes(':email:')
          ? record(11, limit, 321)
          : record(1, limit, 900),
    });
    const response = makeResponse();

    const error = await catchHttpException(
      guard.canActivate(
        makeContext({ ip: IP, body: { email: EMAIL } }, response),
      ),
    );

    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error.getResponse()).toEqual({
      statusCode: 429,
      message: 'Too many requests. Please wait before trying again.',
      error: 'Too Many Requests',
      errorCode: 'rate_limited',
    });
    expect(increment).toHaveBeenCalledTimes(2);
    expect(response.headers).toEqual({
      [RATE_LIMIT_HEADERS.limit]: '10',
      [RATE_LIMIT_HEADERS.remaining]: '0',
      [RATE_LIMIT_HEADERS.reset]: '321',
      [RATE_LIMIT_HEADERS.retryAfter]: '321',
    });
  });

  it('answers 429 with headers of the blocking IP counter', async () => {
    const { guard } = makeGuard('register', {
      increment: async (storageKey, _ttl, limit) =>
        storageKey.includes(':ip:') ? record(21, limit, 1_234) : record(1, 3),
    });
    const response = makeResponse();

    const error = await catchHttpException(
      guard.canActivate(makeContext({ ip: IP, body: {} }, response)),
    );

    expect(error.getStatus()).toBe(429);
    expect(response.headers).toEqual({
      [RATE_LIMIT_HEADERS.limit]: '20',
      [RATE_LIMIT_HEADERS.remaining]: '0',
      [RATE_LIMIT_HEADERS.reset]: '1234',
      [RATE_LIMIT_HEADERS.retryAfter]: '1234',
    });
  });

  it('still increments both counters when one is already blocked', async () => {
    const { guard, increment } = makeGuard('register', {
      increment: async (storageKey, _ttl, limit) =>
        storageKey.includes(':ip:')
          ? record(21, limit, 100)
          : record(1, limit, 200),
    });
    const response = makeResponse();

    await catchHttpException(
      guard.canActivate(
        makeContext({ ip: IP, body: { email: EMAIL } }, response),
      ),
    );

    expect(increment).toHaveBeenCalledTimes(2);
  });

  it('uses the longest retry and its headers when both counters are blocked', async () => {
    const { guard } = makeGuard('login', {
      increment: async (storageKey, _ttl, limit) =>
        storageKey.includes(':email:')
          ? record(11, limit, 400)
          : record(31, limit, 100),
    });
    const response = makeResponse();

    await catchHttpException(
      guard.canActivate(
        makeContext({ ip: IP, body: { email: EMAIL } }, response),
      ),
    );

    expect(response.headers[RATE_LIMIT_HEADERS.retryAfter]).toBe('400');
    expect(response.headers[RATE_LIMIT_HEADERS.limit]).toBe('10');
    expect(response.headers[RATE_LIMIT_HEADERS.reset]).toBe('400');
    expect(response.headers[RATE_LIMIT_HEADERS.remaining]).toBe('0');
  });

  it('never sends Retry-After or reset below one second', async () => {
    const { guard } = makeGuard('login', {
      increment: async (): Promise<RateLimitStorageRecord> => ({
        totalHits: 100,
        timeToExpire: 0,
        isBlocked: true,
        timeToBlockExpire: 0,
      }),
    });
    const response = makeResponse();

    await catchHttpException(
      guard.canActivate(makeContext({ ip: IP }, response)),
    );

    expect(response.headers[RATE_LIMIT_HEADERS.retryAfter]).toBe('1');
    expect(response.headers[RATE_LIMIT_HEADERS.reset]).toBe('1');
  });

  it('fails open without headers when storage returns totalHits 0', async () => {
    const { guard, increment } = makeGuard('login', {
      increment: async () => FAIL_OPEN_RECORD,
    });
    const response = makeResponse();

    await expect(
      guard.canActivate(makeContext({ ip: IP, body: {} }, response)),
    ).resolves.toBe(true);
    expect(increment).toHaveBeenCalledOnce();
    expect(response.headers).toEqual({});
  });

  it('fails open without headers when one counter fails and the other works', async () => {
    const { guard } = makeGuard('login', {
      increment: async (storageKey, _ttl, limit) =>
        storageKey.includes(':email:')
          ? FAIL_OPEN_RECORD
          : record(5, limit, 700),
    });
    const response = makeResponse();

    await expect(
      guard.canActivate(
        makeContext({ ip: IP, body: { email: EMAIL } }, response),
      ),
    ).resolves.toBe(true);
    expect(response.headers).toEqual({});
  });

  it('fails open without headers when one counter fails and the other is blocked', async () => {
    const { guard } = makeGuard('login', {
      increment: async (storageKey, _ttl, limit) =>
        storageKey.includes(':email:')
          ? FAIL_OPEN_RECORD
          : record(31, limit, 900),
    });
    const response = makeResponse();

    await expect(
      guard.canActivate(
        makeContext({ ip: IP, body: { email: EMAIL } }, response),
      ),
    ).resolves.toBe(true);
    expect(response.headers).toEqual({});
  });

  it('fails open when the storage rejects', async () => {
    const { guard } = makeGuard('login', {
      increment: async () => {
        throw new Error('storage is down');
      },
    });
    const response = makeResponse();

    await expect(
      guard.canActivate(
        makeContext({ ip: IP, body: { email: EMAIL } }, response),
      ),
    ).resolves.toBe(true);
    expect(response.headers).toEqual({});
  });
});
