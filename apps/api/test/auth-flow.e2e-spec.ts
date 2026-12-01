import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { PasswordHasher } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { INestApplication, type LoggerService } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import { emailVerificationCodes } from './../src/auth/email-verification-codes.table.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import { findMessages, latestCode } from './mailpit.js';

// Register, verify the email, login and logout through the endpoints, with
// real users, cookies and emails. Needs PostgreSQL with migrations applied
// and Mailpit (`pnpm infra:up`, `pnpm --filter api db:migrate`). Every test
// registers its own email, so files running in parallel don't clash. The code
// rules themselves (cooldown, attempts, expiry) — email-verification.e2e-spec.ts.
describe('Register, verify, login, logout (e2e, PostgreSQL)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const emails: string[] = [];

  async function createApp(logger?: LoggerService) {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // The production cost (logN 17) is ~100 ms per check; tests don't need it.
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
    // Sessions and codes go with their users (ON DELETE CASCADE).
    if (emails.length > 0) {
      await db.delete(users).where(inArray(users.email, emails));
    }
    await app.close();
  });

  function newAccount() {
    const email = `flow-${randomUUID()}@example.test`;
    emails.push(email);
    // Unique, so a search for it in logs finds only this test's password.
    return { name: 'Ann', email, password: `pw-${randomUUID()}` };
  }

  const foreignOrigin = 'https://evil.example';

  /**
   * The session cookie a response set, as `name=value` for a Cookie header.
   * `sid` with the dev CORS_ORIGIN (src/auth/session-cookie.ts).
   */
  function sessionCookie(response: request.Response): string {
    const setCookie = response.get('Set-Cookie') ?? [];
    const cookie = setCookie.find((c) => c.startsWith('sid='));
    if (!cookie) throw new Error('The response set no session cookie');
    return cookie.split(';')[0];
  }

  const http = () => request(app.getHttpServer());
  const me = (cookie: string) =>
    http().get('/api/auth/me').set('Cookie', cookie);
  const register = (body: object) =>
    http().post('/api/auth/register').send(body);
  const login = (body: object) => http().post('/api/auth/login').send(body);
  const verifyEmail = (body: object) =>
    http().post('/api/auth/verify-email').send(body);

  /** What the frontend does: register, then the code from the email. */
  async function signUp() {
    const account = newAccount();
    await register(account).expect(202);
    const code = await latestCode(account.email);
    const verified = await verifyEmail({
      email: account.email,
      password: account.password,
      code,
    }).expect(200);
    return { account, user: verified.body, cookie: sessionCookie(verified) };
  }

  it('register answers 202, emails a code and does not sign in', async () => {
    const account = newAccount();

    const response = await register(account).expect(202);

    expect(response.body).toStrictEqual({ email: account.email });
    expect(response.get('Set-Cookie')).toBeUndefined();
    await expect(latestCode(account.email)).resolves.toMatch(/^\d{6}$/);
  });

  it('register stores the email normalized', async () => {
    const account = newAccount();

    const response = await register({
      ...account,
      email: `  ${account.email.toUpperCase()} `,
    }).expect(202);

    expect(response.body.email).toBe(account.email);
    const rows = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.email, account.email));
    expect(rows).toEqual([{ email: account.email }]);
  });

  it('login answers 403 email_not_verified until the code is entered', async () => {
    const account = newAccount();
    await register(account).expect(202);

    const response = await login({
      email: account.email,
      password: account.password,
    }).expect(403);

    expect(response.body).toMatchObject({
      statusCode: 403,
      errorCode: 'email_not_verified',
    });
    expect(response.get('Set-Cookie')).toBeUndefined();
  });

  it('verify-email with the emailed code signs the user in', async () => {
    const account = newAccount();
    await register(account).expect(202);

    const response = await verifyEmail({
      email: account.email,
      password: account.password,
      code: await latestCode(account.email),
    }).expect(200);

    expect(response.body).toStrictEqual({
      id: expect.any(String),
      email: account.email,
      name: account.name,
    });
    const { body } = await me(sessionCookie(response)).expect(200);
    expect(body).toStrictEqual(response.body);
    const [row] = await db
      .select({ emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.id, response.body.id));
    expect(row.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it('login signs in a verified user', async () => {
    const { account, user } = await signUp();

    const response = await login({
      email: account.email,
      password: account.password,
    }).expect(200);

    expect(response.body).toStrictEqual(user);
    await me(sessionCookie(response)).expect(200);
  });

  it('login replaces the session the browser already had', async () => {
    // Session fixation defence in SignInService: the old cookie stops working.
    const { account, cookie: oldCookie } = await signUp();

    const response = await login({
      email: account.email,
      password: account.password,
    })
      .set('Cookie', oldCookie)
      .expect(200);

    await me(oldCookie).expect(401);
    await me(sessionCookie(response)).expect(200);
  });

  it('logout ends the session and clears the cookie', async () => {
    const { cookie } = await signUp();

    const response = await http()
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .expect(204);

    expect(response.get('Set-Cookie')).toEqual([
      expect.stringMatching(/^sid=;.*Max-Age=0/),
    ]);
    // The old cookie is dead on the server too, not only in this browser.
    await me(cookie).expect(401);
  });

  it('register of a verified email answers the same and tells the owner', async () => {
    const { account } = await signUp();

    // Another case of the same email: one account (the email is normalized).
    const response = await register({
      ...account,
      email: account.email.toUpperCase(),
      password: 'another-password',
    }).expect(202);

    expect(response.body).toStrictEqual({ email: account.email });
    expect(response.get('Set-Cookie')).toBeUndefined();
    const [newest] = await findMessages(account.email, 2);
    expect(newest.Subject).toBe('У вас уже есть аккаунт');
    // The password is still the first one.
    await login({ email: account.email, password: account.password }).expect(
      200,
    );
    await login({ email: account.email, password: 'another-password' }).expect(
      401,
    );
  });

  it('login answers one 401 for an unknown email and a wrong password', async () => {
    const { account } = await signUp();

    const wrongPassword = await login({
      email: account.email,
      password: 'wrong-password',
    }).expect(401);
    const unknownEmail = await login({
      email: `nobody-${randomUUID()}@example.test`,
      password: account.password,
    }).expect(401);

    expect(wrongPassword.body).toStrictEqual({
      statusCode: 401,
      message: 'Invalid email or password',
      error: 'Unauthorized',
      errorCode: 'invalid_credentials',
    });
    expect(unknownEmail.body).toStrictEqual(wrongPassword.body);
    expect(wrongPassword.get('Set-Cookie')).toBeUndefined();
    expect(unknownEmail.get('Set-Cookie')).toBeUndefined();
  });

  it('stores the password as a scrypt hash', async () => {
    const account = newAccount();
    await register(account).expect(202);

    const [row] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, account.email));
    expect(row.passwordHash).toMatch(/^\$scrypt\$/);
    expect(row.passwordHash).not.toContain(account.password);
  });

  // test/auth.e2e-spec.ts checks the 403 itself; these check it with a valid
  // body, so the request would succeed from the frontend's origin.
  describe('from a foreign origin', () => {
    it('register answers 403 and creates no user', async () => {
      const account = newAccount();

      await register(account)
        .set('Origin', foreignOrigin)
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(403);

      const rows = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, account.email));
      expect(rows).toEqual([]);
    });

    it('login answers 403 and sets no cookie, even with the right password', async () => {
      const { account } = await signUp();

      const response = await login({
        email: account.email,
        password: account.password,
      })
        .set('Origin', foreignOrigin)
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(403);

      expect(response.get('Set-Cookie')).toBeUndefined();
    });

    it('verify-email answers 403 and spends no attempt', async () => {
      const account = newAccount();
      await register(account).expect(202);
      const code = await latestCode(account.email);

      const response = await verifyEmail({
        email: account.email,
        password: account.password,
        code,
      })
        .set('Origin', foreignOrigin)
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(403);

      expect(response.get('Set-Cookie')).toBeUndefined();
      const [row] = await db
        .select({ attempts: emailVerificationCodes.attempts })
        .from(emailVerificationCodes)
        .innerJoin(users, eq(users.id, emailVerificationCodes.userId))
        .where(eq(users.email, account.email));
      expect(row.attempts).toBe(0);
    });
  });

  // Passwords, email codes and session tokens must not reach logs (apps/api
  // AGENTS.md, ADR-0017).
  // Catches everything the app writes through the Nest logger (the package's
  // loggers too) and console (where Drizzle would log queries), over a whole
  // flow with its failures, then looks for the secrets in it.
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

    it('never contain the password, the code or the session token', async () => {
      for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, method).mockImplementation(capture);
      }
      const server = logApp.getHttpServer();
      const account = newAccount();
      const credentials = { email: account.email, password: account.password };
      const responses: request.Response[] = [];
      const post = (path: string, body: object, status: number) =>
        request(server).post(path).send(body).expect(status);
      try {
        responses.push(
          await post('/api/auth/register', account, 202),
          await post(
            '/api/auth/register',
            { ...account, email: 'not-an-email' },
            400,
          ),
          await post('/api/auth/login', credentials, 403),
        );
        const code = await latestCode(account.email);
        // A wrong code that differs from the right one in one digit.
        const wrongCode = `${(Number(code[0]) + 1) % 10}${code.slice(1)}`;
        responses.push(
          await post(
            '/api/auth/verify-email',
            { ...credentials, code: wrongCode },
            400,
          ),
        );
        const verified = await post(
          '/api/auth/verify-email',
          { ...credentials, code },
          200,
        );
        responses.push(
          verified,
          // A verified email now: the account-exists email, the same 202.
          await post('/api/auth/register', account, 202),
          await post(
            '/api/auth/login',
            { ...credentials, password: `${account.password}x` },
            401,
          ),
        );
        const loggedIn = await post('/api/auth/login', credentials, 200);
        responses.push(loggedIn);
        const cookie = sessionCookie(loggedIn);
        responses.push(
          await request(server)
            .get('/api/auth/me')
            .set('Cookie', cookie)
            .expect(200),
          await request(server)
            .post('/api/auth/logout')
            .set('Cookie', cookie)
            .expect(204),
        );

        // Proves the capture works: Nest logged the routes at startup.
        expect(logged.join('\n')).toContain('/api/auth/login');
        const tokens = [sessionCookie(verified), cookie].map(
          (c) => c.split('=')[1],
        );
        for (const secret of [account.password, code, ...tokens]) {
          expect(logged.join('\n')).not.toContain(secret);
          // Not echoed in a response body either (e.g. a validation error).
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
