import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { INestApplication, type LoggerService } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { createClient, type RedisClientType } from 'redis';
import request from 'supertest';
import { App } from 'supertest/types.js';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { inArray } from 'drizzle-orm';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import { AuthService } from './../src/auth/auth.service.js';
import type { Env } from './../src/config/env.schema.js';
import type { Database } from './../src/database/database.js';
import { MailService } from './../src/mail/mail.service.js';
import { RATE_LIMIT_HEADERS } from './../src/rate-limit/rate-limit.headers.js';
import {
  RATE_LIMIT_POLICIES,
  type RateLimitPolicyName,
} from './../src/rate-limit/rate-limit.policies.js';
import {
  RATE_LIMIT_SETTINGS,
  type RateLimitSettings,
} from './../src/rate-limit/rate-limit.settings.js';
import { RedisThrottlerStorage } from './../src/rate-limit/redis-throttler.storage.js';
import { users } from './../src/users/users.table.js';
import { InvitationsService } from './../src/workspaces/invitations.service.js';
import { countMessages, findMessages, latestCode } from './mailpit.js';

// KAN-124 against real Redis, PostgreSQL and Mailpit: limits of every public
// auth route, 429 shape and headers, isolation across backend instances,
// TRUST_PROXY, fail-open when Redis is down and RATE_LIMIT_ENABLED=false.
// Every test sets a fresh Redis namespace and its own emails, so tests don't
// see each other's counters and never call FLUSHDB. The general e2e suite runs
// with RATE_LIMIT_ENABLED=false (vitest.config.e2e.ts); here the app overrides
// RATE_LIMIT_SETTINGS to turn the limiter on.

const TOKEN = 'q8Zr3vT1xLmN5pW7yB2cD4fG6hJ9kS0a';
const RATE_LIMIT_MESSAGE =
  'Too many requests. Please wait before trying again.';

const newNamespace = () => `e2e-ratelimit-${randomUUID()}`;
const newEmail = (prefix = 'rl') => `${prefix}-${randomUUID()}@example.test`;

const redisConfig = (config: ConfigService<Env, true>) => ({
  host: config.get('REDIS_HOST', { infer: true }),
  port: config.get('REDIS_PORT', { infer: true }),
  db: config.get('REDIS_DB', { infer: true }),
});

interface CreateTestAppOptions {
  settings?: RateLimitSettings;
  storage?: ThrottlerStorage;
  logger?: LoggerService;
  /** Makes setupApp read this value for TRUST_PROXY without touching env. */
  trustProxy?: number;
}

async function createTestApp(
  options: CreateTestAppOptions = {},
): Promise<INestApplication<App>> {
  let builder = Test.createTestingModule({ imports: [AppModule] })
    // The production cost (logN 17) is ~100 ms per hash; tests don't need it.
    .overrideProvider(PasswordHasher)
    .useValue(new PasswordHasher({ logN: 10 }));
  if (options.settings) {
    builder = builder
      .overrideProvider(RATE_LIMIT_SETTINGS)
      .useValue(options.settings);
  }
  if (options.storage) {
    builder = builder
      .overrideProvider(ThrottlerStorage)
      .useValue(options.storage);
  }
  const moduleRef = await builder.compile();

  if (options.trustProxy !== undefined) {
    const config = moduleRef.get(ConfigService);
    const originalGet = config.get.bind(config);
    const trustProxy = options.trustProxy;
    const get = (key: string, ...rest: unknown[]): unknown =>
      key === 'TRUST_PROXY'
        ? trustProxy
        : (originalGet as (...args: unknown[]) => unknown)(key, ...rest);
    vi.spyOn(config, 'get').mockImplementation(
      get as unknown as ConfigService['get'],
    );
  }

  const app = moduleRef.createNestApplication<INestApplication<App>>();
  if (options.logger) app.useLogger(options.logger);
  setupApp(app);
  await app.init();
  return app;
}

const header = (response: request.Response, name: string) =>
  response.headers[name.toLowerCase()];

const expectNoRateLimitHeaders = (response: request.Response) => {
  for (const name of Object.values(RATE_LIMIT_HEADERS)) {
    expect(header(response, name)).toBeUndefined();
  }
};

const expectAllowed = (
  response: request.Response,
  limit: number,
  remaining: number,
) => {
  expect(response.status).not.toBe(429);
  expect(header(response, RATE_LIMIT_HEADERS.limit)).toBe(String(limit));
  expect(header(response, RATE_LIMIT_HEADERS.remaining)).toBe(
    String(remaining),
  );
};

function expectRateLimited(
  response: request.Response,
  limit: number,
  maxWindowSeconds: number,
): void {
  expect(response.status).toBe(429);
  expect(response.body).toEqual({
    statusCode: 429,
    message: RATE_LIMIT_MESSAGE,
    error: 'Too Many Requests',
    errorCode: 'rate_limited',
  });
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(header(response, RATE_LIMIT_HEADERS.limit)).toBe(String(limit));
  expect(header(response, RATE_LIMIT_HEADERS.remaining)).toBe('0');
  const reset = Number(header(response, RATE_LIMIT_HEADERS.reset));
  const retryAfter = Number(header(response, RATE_LIMIT_HEADERS.retryAfter));
  expect(Number.isInteger(reset)).toBe(true);
  expect(reset).toBeGreaterThanOrEqual(1);
  expect(reset).toBeLessThanOrEqual(maxWindowSeconds);
  expect(retryAfter).toBe(reset);
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('Rate limiting of public auth routes (e2e, Redis, PostgreSQL)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const emails: string[] = [];
  const settings: RateLimitSettings = {
    enabled: true,
    namespace: newNamespace(),
  };

  beforeAll(async () => {
    app = await createTestApp({ settings });
    db = app.get<Database>(getDrizzleToken());
  });

  beforeEach(() => {
    settings.namespace = newNamespace();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (emails.length > 0) {
      await db.delete(users).where(inArray(users.email, emails));
    }
    await app.close();
  });

  const http = (target: INestApplication<App> = app) =>
    request(target.getHttpServer());
  const post = (
    path: string,
    body: object = {},
    target: INestApplication<App> = app,
  ) => http(target).post(path).send(body);

  const ipRoutes: Array<{
    policy: RateLimitPolicyName;
    path: string;
    method?: 'post' | 'get';
  }> = [
    { policy: 'login', path: '/api/auth/login' },
    { policy: 'register', path: '/api/auth/register' },
    { policy: 'verify-email', path: '/api/auth/verify-email' },
    {
      policy: 'verify-email-resend',
      path: '/api/auth/verify-email/resend',
    },
    { policy: 'forgot-password', path: '/api/auth/forgot-password' },
    { policy: 'reset-password', path: '/api/auth/reset-password' },
    {
      policy: 'invitation-register',
      path: `/api/invitations/by-token/${TOKEN}/register`,
    },
    { policy: 'github-start', path: '/api/auth/github', method: 'get' },
    {
      policy: 'github-callback',
      path: '/api/auth/github/callback',
      method: 'get',
    },
  ];

  const emailRoutes: Array<{
    policy: RateLimitPolicyName;
    path: string;
  }> = [
    { policy: 'login', path: '/api/auth/login' },
    { policy: 'register', path: '/api/auth/register' },
    { policy: 'verify-email', path: '/api/auth/verify-email' },
    {
      policy: 'verify-email-resend',
      path: '/api/auth/verify-email/resend',
    },
    { policy: 'forgot-password', path: '/api/auth/forgot-password' },
  ];

  describe('per-IP counter of every protected route', () => {
    it.each(ipRoutes)(
      '$policy allows its limit and answers 429 above it',
      async ({ policy, path, method = 'post' }) => {
        const { limit, windowMs } = RATE_LIMIT_POLICIES[policy].ip;
        const maxWindowSeconds = Math.ceil(windowMs / 1000);
        const send = () =>
          method === 'get' ? http().get(path) : post(path, {});

        for (let i = 1; i <= limit; i++) {
          const response = await send();
          expectAllowed(response, limit, limit - i);
        }

        const blocked = await send();
        expectRateLimited(blocked, limit, maxWindowSeconds);
      },
    );
  });

  describe('per-IP-and-email counter', () => {
    it.each(emailRoutes)(
      '$policy counts the normalized email separately and blocks the same email',
      async ({ policy, path }) => {
        const emailPolicy = RATE_LIMIT_POLICIES[policy].email;
        expect(emailPolicy).toBeDefined();
        if (!emailPolicy) return;
        const { limit, windowMs } = emailPolicy;
        const maxWindowSeconds = Math.ceil(windowMs / 1000);
        const email = newEmail(`policy-${policy}`);

        for (let i = 1; i <= limit; i++) {
          // Mixed case and surrounding spaces are one email: trim → NFC → lower case.
          const raw = i % 2 === 0 ? `  ${email.toUpperCase()}  ` : email;
          const response = await post(path, { email: raw });
          expectAllowed(response, limit, limit - i);
        }

        const blocked = await post(path, { email: ` ${email.toUpperCase()} ` });
        expectRateLimited(blocked, limit, maxWindowSeconds);
      },
    );

    it.each([
      { policy: 'reset-password' as const, path: '/api/auth/reset-password' },
      {
        policy: 'invitation-register' as const,
        path: `/api/invitations/by-token/${TOKEN}/register`,
      },
    ])(
      '$policy counts only the IP even when the body has an email',
      async ({ policy, path }) => {
        const { limit } = RATE_LIMIT_POLICIES[policy].ip;
        const email = newEmail('ip-only');

        // Four requests would exceed the 3/hour email limits of other routes.
        for (let i = 1; i <= 4; i++) {
          const response = await post(path, { email });
          expectAllowed(response, limit, limit - i);
        }
      },
    );

    it('separates the IP-and-email counter for another client IP', async () => {
      const trustedSettings: RateLimitSettings = {
        enabled: true,
        namespace: newNamespace(),
      };
      const trustedApp = await createTestApp({
        settings: trustedSettings,
        trustProxy: 1,
      });
      try {
        const path = '/api/auth/register';
        const email = newEmail('ip-email-pair');
        const firstIp = '198.51.100.10';
        const secondIp = '203.0.113.20';

        for (let i = 0; i < 3; i++) {
          const response = await http(trustedApp)
            .post(path)
            .set('X-Forwarded-For', firstIp)
            .send({ email });
          expect(response.status).toBe(400);
        }
        expectRateLimited(
          await http(trustedApp)
            .post(path)
            .set('X-Forwarded-For', firstIp)
            .send({ email }),
          3,
          3600,
        );

        // The same email from another IP has its own IP-and-email counter.
        const otherClient = await http(trustedApp)
          .post(path)
          .set('X-Forwarded-For', secondIp)
          .send({ email });
        expect(otherClient.status).toBe(400);
        expectAllowed(otherClient, 3, 2);
      } finally {
        await trustedApp.close();
      }
    });
  });

  it('answers 429 before validation, the handler, mail or password hashing', async () => {
    const email = newEmail('blocked');
    for (let i = 0; i < 3; i++) {
      const allowed = await post('/api/auth/register', { email });
      expect(allowed.status).toBe(400);
    }

    const hashSpy = vi.spyOn(app.get(PasswordHasher), 'hash');
    const registerSpy = vi.spyOn(app.get(AuthService), 'register');
    const mailSpy = vi.spyOn(app.get(MailService), 'send');

    // Invalid body: without the limiter this would be a 400 from validation.
    const invalid = await post('/api/auth/register', { email });
    expectRateLimited(invalid, 3, 3600);

    // A valid body would create the account, hash the password and send mail.
    const valid = await post('/api/auth/register', {
      name: 'Ann',
      email,
      password: 'correct-horse-battery',
    });
    expectRateLimited(valid, 3, 3600);

    expect(hashSpy).not.toHaveBeenCalled();
    expect(registerSpy).not.toHaveBeenCalled();
    expect(mailSpy).not.toHaveBeenCalled();
    expect(await countMessages(email)).toBe(0);
  });

  it('answers 429 on registering by an invitation link before hashing or the handler', async () => {
    const path = `/api/invitations/by-token/${TOKEN}/register`;
    const { limit, windowMs } = RATE_LIMIT_POLICIES['invitation-register'].ip;
    for (let i = 0; i < limit; i++) {
      const allowed = await post(path, {});
      expect(allowed.status).toBe(400);
    }

    const hashSpy = vi.spyOn(app.get(PasswordHasher), 'hash');
    const handlerSpy = vi.spyOn(app.get(InvitationsService), 'registerByToken');
    const blocked = await post(path, {
      name: 'Ann',
      password: 'correct-horse-battery',
    });

    expectRateLimited(blocked, limit, Math.ceil(windowMs / 1000));
    expect(hashSpy).not.toHaveBeenCalled();
    expect(handlerSpy).not.toHaveBeenCalled();
  });

  it('keeps the 60 s cooldown of verification codes and password reset while limiting', async () => {
    const email = newEmail('cooldown');
    emails.push(email);
    const account = {
      name: 'Ann',
      email,
      password: 'correct-horse-battery',
    };
    await post('/api/auth/register', account).expect(202);
    await latestCode(email);

    // Three resends pass the 3/hour email counter, but the 60 s cooldown sends
    // no second code.
    for (let i = 0; i < 3; i++) {
      const response = await post('/api/auth/verify-email/resend', { email });
      expect(response.status).toBe(204);
      expect(header(response, RATE_LIMIT_HEADERS.limit)).toBe('3');
      expect(header(response, RATE_LIMIT_HEADERS.remaining)).toBe(
        String(2 - i),
      );
    }
    expect(await countMessages(email)).toBe(1);
    expectRateLimited(
      await post('/api/auth/verify-email/resend', { email }),
      3,
      3600,
    );
    expect(await countMessages(email)).toBe(1);

    // Same for password reset: one email in 60 s, the rest wait for the limit.
    await post('/api/auth/forgot-password', { email }).expect(204);
    await findMessages(email, 2);
    expect(await countMessages(email)).toBe(2);
    await post('/api/auth/forgot-password', { email }).expect(204);
    await post('/api/auth/forgot-password', { email }).expect(204);
    expect(await countMessages(email)).toBe(2);
    expectRateLimited(
      await post('/api/auth/forgot-password', { email }),
      3,
      3600,
    );
    expect(await countMessages(email)).toBe(2);
  });

  it('leaves unprotected routes alone: no counters, headers or 429', async () => {
    const requests = [
      { method: 'get', path: '/api/health', expected: 200 },
      { method: 'post', path: '/api/auth/logout', expected: 204 },
      { method: 'get', path: '/api/auth/me', expected: 401 },
      {
        method: 'get',
        path: `/api/invitations/by-token/${TOKEN}`,
        expected: 404,
      },
    ] as const;

    // More than the smallest IP limit (10/hour).
    for (let i = 0; i < 11; i++) {
      for (const { method, path, expected } of requests) {
        const response =
          method === 'get' ? await http().get(path) : await post(path);
        expect(response.status).toBe(expected);
        expectNoRateLimitHeaders(response);
      }
    }
  });

  it('shares counters between two backend instances through Redis', async () => {
    const secondarySettings: RateLimitSettings = {
      enabled: true,
      namespace: settings.namespace,
    };
    const second = await createTestApp({ settings: secondarySettings });
    try {
      const email = newEmail('two-instances');
      await post('/api/auth/register', { email }).expect(400);
      await post('/api/auth/register', { email }).expect(400);
      const third = await post('/api/auth/register', { email }, second).expect(
        400,
      );
      expect(header(third, RATE_LIMIT_HEADERS.limit)).toBe('3');
      expect(header(third, RATE_LIMIT_HEADERS.remaining)).toBe('0');

      const blocked = await post('/api/auth/register', { email });
      expectRateLimited(blocked, 3, 3600);
    } finally {
      await second.close();
    }
  });

  it('TRUST_PROXY=0 ignores X-Forwarded-For: rotating it does not bypass the limit', async () => {
    const path = '/api/auth/reset-password';
    const { limit, windowMs } = RATE_LIMIT_POLICIES['reset-password'].ip;
    for (let i = 0; i < limit; i++) {
      const response = await http()
        .post(path)
        .set('X-Forwarded-For', `198.51.100.${i + 1}`)
        .send({});
      expect(response.status).toBe(400);
    }

    const blocked = await http()
      .post(path)
      .set('X-Forwarded-For', '203.0.113.200')
      .send({});
    expectRateLimited(blocked, limit, Math.ceil(windowMs / 1000));
  });

  it('TRUST_PROXY=1 takes the client IP from X-Forwarded-For', async () => {
    const trustedSettings: RateLimitSettings = {
      enabled: true,
      namespace: newNamespace(),
    };
    const trustedApp = await createTestApp({
      settings: trustedSettings,
      trustProxy: 1,
    });
    try {
      const path = '/api/auth/reset-password';
      const { limit, windowMs } = RATE_LIMIT_POLICIES['reset-password'].ip;
      const maxWindowSeconds = Math.ceil(windowMs / 1000);

      for (let i = 0; i < limit; i++) {
        const response = await http(trustedApp)
          .post(path)
          .set('X-Forwarded-For', '198.51.100.10')
          .send({});
        expect(response.status).toBe(400);
      }
      expectRateLimited(
        await http(trustedApp)
          .post(path)
          .set('X-Forwarded-For', '198.51.100.10')
          .send({}),
        limit,
        maxWindowSeconds,
      );

      // Another client behind the same proxy has its own IP counter.
      const otherClient = await http(trustedApp)
        .post(path)
        .set('X-Forwarded-For', '203.0.113.20')
        .send({});
      expectAllowed(otherClient, limit, limit - 1);
    } finally {
      await trustedApp.close();
    }
  });

  it('fails open when Redis is unavailable, warns without PII and sets no headers', async () => {
    const warnings: string[] = [];
    const storage = new RedisThrottlerStorage(
      {
        host: '127.0.0.1',
        // Nothing listens on port 1: connecting fails at once.
        port: 1,
        db: 0,
        connectTimeoutMs: 250,
        commandTimeoutMs: 250,
      },
      { warn: (message) => warnings.push(message) },
    );
    const failOpenSettings: RateLimitSettings = {
      enabled: true,
      namespace: newNamespace(),
    };
    const failOpenApp = await createTestApp({
      settings: failOpenSettings,
      storage,
    });
    const email = newEmail('fail-open');
    try {
      // Four requests exceed the 3/hour email limit; all pass the guard.
      for (let i = 0; i < 4; i++) {
        const response = await http(failOpenApp)
          .post('/api/auth/register')
          .send({ email });
        expect(response.status).toBe(400);
        expectNoRateLimitHeaders(response);
      }
    } finally {
      await failOpenApp.close();
      await storage.onApplicationShutdown();
    }

    expect(warnings.length).toBeGreaterThan(0);
    for (const message of warnings) {
      expect(message).toContain('Redis rate limit');
      expect(message).not.toContain(email);
      expect(message).not.toContain('127.0.0.1');
      expect(message).not.toContain('ratelimit:');
    }
  });

  it('does nothing when RATE_LIMIT_ENABLED=false', async () => {
    // The e2e env sets RATE_LIMIT_ENABLED=false, so this app keeps the real
    // module wiring (no override of RATE_LIMIT_SETTINGS).
    const disabledApp = await createTestApp();
    try {
      expect(disabledApp.get<RateLimitSettings>(RATE_LIMIT_SETTINGS)).toEqual({
        enabled: false,
        namespace: 'api',
      });

      const email = newEmail('disabled');
      for (let i = 0; i < 5; i++) {
        const register = await http(disabledApp)
          .post('/api/auth/register')
          .send({ email });
        expect(register.status).toBe(400);
        expectNoRateLimitHeaders(register);
      }
      for (let i = 0; i < 11; i++) {
        const login = await http(disabledApp).post('/api/auth/login').send({});
        expect(login.status).toBe(400);
        expectNoRateLimitHeaders(login);
      }
    } finally {
      await disabledApp.close();
    }
  });
});

describe('Redis fixed-window script (e2e, Redis)', () => {
  let moduleFixture: TestingModule;

  beforeAll(async () => {
    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
  });

  afterAll(async () => {
    await moduleFixture.close();
  });

  it('does not extend the window, repairs a missing TTL and expires by itself', async () => {
    const config = moduleFixture.get<ConfigService<Env, true>>(ConfigService);
    const redis = redisConfig(config);
    const storage = new RedisThrottlerStorage({
      ...redis,
      connectTimeoutMs: 1000,
      commandTimeoutMs: 1000,
    });
    const client: RedisClientType = createClient({
      socket: {
        host: redis.host,
        port: redis.port,
        connectTimeout: 1000,
      },
      database: redis.db,
    });
    client.on('error', () => undefined);
    await client.connect();

    const key = `ratelimit:e2e-script-${randomUUID()}:login:ip:hash`;
    const noTtlKey = `${key}:no-ttl`;
    const shortKey = `${key}:short`;
    try {
      const first = await storage.increment(key, 5000, 5, 5000, 'login');
      expect(first.totalHits).toBe(1);
      expect(first.isBlocked).toBe(false);
      const expiresAt = await client.pExpireTime(key);
      expect(expiresAt).toBeGreaterThan(0);

      await sleep(1100);
      const second = await storage.increment(key, 5000, 5, 5000, 'login');
      // The second request counted in the same fixed window: PEXPIRETIME did
      // not move, while the reported time to reset decreased.
      expect(await client.pExpireTime(key)).toBe(expiresAt);
      expect(second.totalHits).toBe(2);
      expect(second.isBlocked).toBe(false);
      expect(second.timeToExpire).toBeLessThan(first.timeToExpire);
      expect(second.timeToExpire).toBeGreaterThanOrEqual(1);

      // A key left without TTL (e.g. from before a crash) gets the window back.
      await client.set(noTtlKey, '5');
      const repaired = await storage.increment(
        noTtlKey,
        10_000,
        5,
        10_000,
        'login',
      );
      expect(repaired).toEqual({
        totalHits: 6,
        timeToExpire: 10,
        isBlocked: true,
        timeToBlockExpire: 10,
      });
      const pttl = await client.pTTL(noTtlKey);
      expect(pttl).toBeGreaterThan(0);
      expect(pttl).toBeLessThanOrEqual(10_000);

      // Once the window ends, the next request starts a new count.
      await storage.increment(shortKey, 300, 5, 300, 'login');
      await sleep(400);
      const afterExpiry = await storage.increment(
        shortKey,
        300,
        5,
        300,
        'login',
      );
      expect(afterExpiry.totalHits).toBe(1);
      expect(afterExpiry.isBlocked).toBe(false);
    } finally {
      await client.del([key, noTtlKey, shortKey]);
      await client.close();
      await storage.onApplicationShutdown();
    }
  });
});
