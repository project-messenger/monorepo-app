import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { PasswordHasher } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { INestApplication, type LoggerService } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import { emailTokens } from './../src/auth/email-tokens.table.js';
import { emailVerificationCodes as codes } from './../src/auth/email-verification-codes.table.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import {
  countMessages,
  findMessage,
  findMessages,
  latestCode,
} from './mailpit.js';

// KAN-89 against real PostgreSQL and Mailpit: the link from the email, its
// rules (once, 1 hour, only the newest, 60 s between emails), and what a reset
// does to the account. Time is moved in the database (`created_at`,
// `expires_at`) instead of waiting. Every test uses its own email.
describe('Password reset (e2e, PostgreSQL, Mailpit)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const emails: string[] = [];

  async function createApp(logger?: LoggerService) {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    const created = moduleRef.createNestApplication<INestApplication<App>>();
    if (logger) created.useLogger(logger);
    setupApp(created);
    await created.init();
    return created;
  }

  beforeAll(async () => {
    app = await createApp();
    db = app.get<Database>(getDrizzleToken());
  });

  afterAll(async () => {
    // Tokens, codes and sessions go with their users (ON DELETE CASCADE).
    if (emails.length > 0) {
      await db.delete(users).where(inArray(users.email, emails));
    }
    await app.close();
  });

  function newAccount() {
    const email = `reset-${randomUUID()}@example.test`;
    emails.push(email);
    return { name: 'Ann', email, password: `pw-${randomUUID()}` };
  }

  const http = (server = app.getHttpServer()) => request(server);
  const register = (body: object) =>
    http().post('/api/auth/register').send(body);
  const login = (body: object) => http().post('/api/auth/login').send(body);
  const me = (cookie: string) =>
    http().get('/api/auth/me').set('Cookie', cookie);
  const forgot = (email: string) =>
    http().post('/api/auth/forgot-password').send({ email });
  const reset = (token: string, password: string) =>
    http().post('/api/auth/reset-password').send({ token, password });

  function sessionCookie(response: request.Response): string {
    const cookie = (response.get('Set-Cookie') ?? []).find((c) =>
      c.startsWith('sid='),
    );
    if (!cookie) throw new Error('The response set no session cookie');
    return cookie.split(';')[0];
  }

  /** A verified account, signed in: what a user who forgot nothing yet has. */
  async function signedUp() {
    const account = newAccount();
    await register(account).expect(202);
    const code = await latestCode(account.email);
    const verified = await http()
      .post('/api/auth/verify-email')
      .send({ email: account.email, password: account.password, code })
      .expect(200);
    return { ...account, cookie: sessionCookie(verified) };
  }

  /**
   * The token from the newest reset email to `email`, once `count` emails
   * arrived (the first one is the sign-up code).
   */
  async function linkToken(email: string, count: number): Promise<string> {
    await findMessages(email, count);
    const { Subject, Text } = await findMessage(email);
    expect(Subject).toBe('Сброс пароля');
    expect(Text).toContain('http://localhost:3000/reset-password?token=');
    const token = /reset-password\?token=([\w-]+)/.exec(Text)?.[1];
    if (!token) throw new Error(`No reset link in the email to ${email}`);
    return token;
  }

  async function userId(email: string): Promise<string> {
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    return user.id;
  }

  // Moves the account's reset links in time, as if it had passed.
  async function shiftTokens(
    email: string,
    set: { createdAt?: SQL; expiresAt?: SQL },
  ) {
    await db
      .update(emailTokens)
      .set(set)
      .where(eq(emailTokens.userId, await userId(email)));
  }

  const expectInvalidLink = (response: request.Response) =>
    expect(response.body).toMatchObject({
      statusCode: 400,
      errorCode: 'invalid_reset_token',
    });

  it('emails a link that sets a new password once, ends every session and does not sign in', async () => {
    const account = await signedUp();
    const newPassword = `new-${randomUUID()}`;

    await forgot(account.email).expect(204);
    const token = await linkToken(account.email, 2);
    const response = await reset(token, newPassword).expect(204);

    expect(response.get('Set-Cookie')).toBeUndefined();
    await me(account.cookie).expect(401);
    await login({ email: account.email, password: account.password }).expect(
      401,
    );
    await login({ email: account.email, password: newPassword }).expect(200);
    expectInvalidLink(await reset(token, `again-${randomUUID()}`).expect(400));
  });

  it('finds the account by the normalized email', async () => {
    const account = await signedUp();

    await forgot(`  ${account.email.toUpperCase()} `).expect(204);

    await expect(linkToken(account.email, 2)).resolves.toBeTruthy();
  });

  it('answers 204 for an unknown email and sends nothing', async () => {
    const email = `nobody-${randomUUID()}@example.test`;

    await forgot(email).expect(204);

    expect(await countMessages(email)).toBe(0);
  });

  it('verifies an account that never entered its sign-up code', async () => {
    const account = newAccount();
    await register(account).expect(202);
    await latestCode(account.email);
    const newPassword = `new-${randomUUID()}`;

    await forgot(account.email).expect(204);
    await reset(await linkToken(account.email, 2), newPassword).expect(204);

    await login({ email: account.email, password: newPassword }).expect(200);
    const left = await db
      .select()
      .from(codes)
      .where(eq(codes.userId, await userId(account.email)));
    expect(left).toEqual([]);
  });

  describe('the link', () => {
    it('stops working after 1 hour', async () => {
      const account = await signedUp();
      await forgot(account.email).expect(204);
      const token = await linkToken(account.email, 2);

      await shiftTokens(account.email, {
        expiresAt: sql`now() - interval '1 second'`,
      });

      expectInvalidLink(await reset(token, `new-${randomUUID()}`).expect(400));
      await login({ email: account.email, password: account.password }).expect(
        200,
      );
    });

    it('stops working when the password changed after it was sent', async () => {
      const account = await signedUp();
      await forgot(account.email).expect(204);
      const token = await linkToken(account.email, 2);

      // No other way to change a password yet: as a future "change password"
      // would, straight in the table.
      const otherHash = await app
        .get(PasswordHasher)
        .hash(`other-${randomUUID()}`);
      await db
        .update(users)
        .set({ passwordHash: otherHash })
        .where(eq(users.email, account.email));

      expectInvalidLink(await reset(token, `new-${randomUUID()}`).expect(400));
    });

    it('survives a weak password: validation runs before the link is used', async () => {
      const account = await signedUp();
      await forgot(account.email).expect(204);
      const token = await linkToken(account.email, 2);

      const weak = await reset(token, 'short').expect(400);

      expect(weak.body).toMatchObject({ errorCode: 'validation_failed' });
      await reset(token, `new-${randomUUID()}`).expect(204);
    });

    it('works for exactly one of several requests at once', async () => {
      const account = await signedUp();
      await forgot(account.email).expect(204);
      const token = await linkToken(account.email, 2);

      const statuses = await Promise.all(
        Array.from({ length: 5 }, async () => {
          const response = await reset(token, `new-${randomUUID()}`);
          return response.status;
        }),
      );

      expect(statuses.toSorted((a, b) => a - b)).toEqual([
        204, 400, 400, 400, 400,
      ]);
    });

    it('is refused when it is made up', async () => {
      expectInvalidLink(
        await reset('a'.repeat(43), `new-${randomUUID()}`).expect(400),
      );
      expectInvalidLink(
        await reset('not a token', `new-${randomUUID()}`).expect(400),
      );
    });
  });

  describe('60 s between emails', () => {
    it('sends no second email within 60 s; the first link keeps working', async () => {
      const account = await signedUp();
      await forgot(account.email).expect(204);
      const token = await linkToken(account.email, 2);

      await forgot(account.email).expect(204);

      expect(await countMessages(account.email)).toBe(2);
      await reset(token, `new-${randomUUID()}`).expect(204);
    });

    it('sends one email when many requests come at once', async () => {
      const account = await signedUp();

      await Promise.all(
        Array.from({ length: 5 }, () => forgot(account.email).expect(204)),
      );

      await findMessages(account.email, 2);
      expect(await countMessages(account.email)).toBe(2);
      const left = await db
        .select()
        .from(emailTokens)
        .where(eq(emailTokens.userId, await userId(account.email)));
      expect(left).toHaveLength(1);
    });

    it('after 60 s sends a new link, and only the new one works', async () => {
      const account = await signedUp();
      await forgot(account.email).expect(204);
      const first = await linkToken(account.email, 2);
      await shiftTokens(account.email, {
        createdAt: sql`created_at - interval '61 seconds'`,
      });

      await forgot(account.email).expect(204);
      const second = await linkToken(account.email, 3);

      expect(second).not.toBe(first);
      expectInvalidLink(await reset(first, `new-${randomUUID()}`).expect(400));
      await reset(second, `new-${randomUUID()}`).expect(204);
    });
  });

  // Links and passwords must not reach logs or responses (apps/api AGENTS.md).
  describe('logs', () => {
    let logApp: INestApplication<App>;
    const logged: string[] = [];
    const capture = (...args: unknown[]) => {
      logged.push(args.map((a) => inspect(a, { depth: 5 })).join(' '));
    };

    beforeAll(async () => {
      logApp = await createApp({
        log: capture,
        error: capture,
        warn: capture,
        debug: capture,
        verbose: capture,
        fatal: capture,
      });
    });

    afterAll(async () => {
      await logApp.close();
    });

    it('never contain the link token, the new password or the address', async () => {
      for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, method).mockImplementation(capture);
      }
      const server = logApp.getHttpServer();
      const post = (path: string, body: object, status: number) =>
        http(server).post(path).send(body).expect(status);
      try {
        const account = await signedUp();
        const newPassword = `new-${randomUUID()}`;
        const responses = [
          await post(
            '/api/auth/forgot-password',
            { email: account.email },
            204,
          ),
        ];
        const token = await linkToken(account.email, 2);
        responses.push(
          await post(
            '/api/auth/reset-password',
            { token, password: 'short' },
            400,
          ),
          await post(
            '/api/auth/reset-password',
            { token, password: newPassword },
            204,
          ),
          await post(
            '/api/auth/reset-password',
            { token, password: newPassword },
            400,
          ),
        );

        expect(logged.join('\n')).toContain('/api/auth/reset-password');
        for (const secret of [token, newPassword, account.email]) {
          expect(logged.join('\n')).not.toContain(secret);
          for (const response of responses) {
            expect(response.text).not.toContain(secret);
          }
        }
      } finally {
        vi.restoreAllMocks();
      }
    });
  });
});
