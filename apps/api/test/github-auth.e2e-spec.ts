import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { Logger } from '@nestjs/common';
import { PasswordHasher, SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import {
  GithubAccountLinkError,
  GithubAccountsService,
} from './../src/auth/github-accounts.service.js';
import { emailVerificationCodes } from './../src/auth/email-verification-codes.table.js';
import {
  GITHUB_LINK_OAUTH_STATE_COOKIE,
  GITHUB_OAUTH_STATE_COOKIE,
  GITHUB_OAUTH_STATE_HOST_COOKIE,
  parseOAuthState,
} from './../src/auth/github-oauth.js';
import { sessions } from './../src/auth/sessions.table.js';
import { userGithubAccounts } from './../src/auth/user-github-accounts.table.js';
import type { Env } from './../src/config/env.schema.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';

// "Sign in with GitHub" (KAN-56) against real PostgreSQL, with GitHub mocked
// through global fetch: no test ever contacts github.com. Covers the start
// redirect and state cookie, account linking by github_id and verified email,
// new passwordless users, errors/redirects and that tokens and codes never
// reach responses or logs.

const FRONTEND = 'http://localhost:3000';
const CALLBACK_URL = 'http://localhost:3001/api/auth/github/callback';
const CLIENT_ID = 'test-github-client-id';
const CLIENT_SECRET = 'test-github-client-secret';
const ACCESS_TOKEN = 'gho_test_access_token_never_leak';
const CODE = 'one-time-code-never-leak';

interface GithubProfileBody {
  id: number;
  login: string;
  name?: string | null;
}

interface GithubEmailBody {
  email: string;
  primary: boolean;
  verified: boolean;
}

interface GithubMockOptions {
  profile?: GithubProfileBody;
  emails?: GithubEmailBody[];
  tokenStatus?: number;
  tokenBody?: Record<string, unknown>;
  userStatus?: number;
  emailsStatus?: number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockGithub(options: GithubMockOptions = {}) {
  const profile = options.profile ?? {
    id: 123456789,
    login: 'octocat',
    name: 'Octo Cat',
  };
  const emails = options.emails ?? [
    { email: 'octocat@example.test', primary: true, verified: true },
  ];
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchMock = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const requestInit = init ?? {};
      calls.push({ url, init: requestInit });
      if (url === 'https://github.com/login/oauth/access_token') {
        return jsonResponse(
          options.tokenBody ?? {
            access_token: ACCESS_TOKEN,
            refresh_token: 'ghr_test_refresh_token_never_leak',
            expires_in: 28800,
            refresh_token_expires_in: 15897600,
            token_type: 'bearer',
          },
          options.tokenStatus ?? 200,
        );
      }
      if (url === 'https://api.github.com/user') {
        return jsonResponse(profile, options.userStatus ?? 200);
      }
      if (url === 'https://api.github.com/user/emails') {
        return jsonResponse(emails, options.emailsStatus ?? 200);
      }
      throw new Error(`Unexpected GitHub request: ${url}`);
    },
  );
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

const uniqueGithubId = () =>
  100_000_000 + Math.floor(Math.random() * 800_000_000);

describe('GitHub sign-in (e2e, PostgreSQL, GitHub mocked)', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let db: Database;
  const emails: string[] = [];

  async function createSessionUser(prefix: string) {
    const email = newEmail(prefix);
    const [user] = await db
      .insert(users)
      .values({
        email,
        name: `${prefix} user`,
        passwordHash: `hash-${randomUUID()}`,
        emailVerifiedAt: new Date(),
      })
      .returning({ id: users.id });
    const issued = await app.get(SessionService).create(user.id);
    return {
      id: user.id,
      email,
      cookie: issued.cookie.split(';')[0],
    };
  }

  async function startLink(sessionCookieHeader: string, returnTo: string) {
    const started = await http()
      .get('/api/auth/github/link')
      .query({ returnTo })
      .set('Cookie', sessionCookieHeader)
      .expect(302);
    const authorize = new URL(started.headers.location);
    const state = authorize.searchParams.get('state');
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stateCookie = (started.get('Set-Cookie') ?? []).find((cookie) =>
      cookie.startsWith(`${GITHUB_LINK_OAUTH_STATE_COOKIE}=`),
    );
    if (!stateCookie) throw new Error('The link route set no state cookie');
    return {
      state: state as string,
      stateCookiePair: stateCookie.split(';')[0],
    };
  }

  async function createApp() {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // The production cost (logN 17) is ~100 ms per check; tests don't need it.
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    const created = moduleRef.createNestApplication();
    setupApp(created);
    await created.init();
    return created;
  }

  beforeAll(async () => {
    app = await createApp();
    db = app.get<Database>(getDrizzleToken());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    if (emails.length > 0) {
      await db.delete(users).where(inArray(users.email, emails));
    }
    await app.close();
  });

  function newEmail(prefix = 'github') {
    const email = `${prefix}-${randomUUID()}@example.test`;
    emails.push(email);
    return email;
  }

  const http = () => request(app.getHttpServer());

  async function start(
    returnTo?: string,
    headers: Record<string, string> = {},
  ) {
    let req = http().get('/api/auth/github');
    if (returnTo !== undefined) req = req.query({ returnTo });
    if (Object.keys(headers).length > 0) req = req.set(headers);
    const response = await req.expect(302);
    const location = new URL(response.headers.location);
    expect(location.origin + location.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    const state = location.searchParams.get('state');
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const setCookie = response.get('Set-Cookie') ?? [];
    const stateCookie = setCookie.find((cookie) =>
      cookie.startsWith(`${GITHUB_OAUTH_STATE_COOKIE}=`),
    );
    if (!stateCookie) throw new Error('The start route set no state cookie');
    const parsed = parseOAuthState(
      stateCookie.split(';')[0].slice(`${GITHUB_OAUTH_STATE_COOKIE}=`.length),
    );
    expect(parsed?.state).toBe(state);
    return {
      response,
      location,
      state: state as string,
      cookie: stateCookie.split(';')[0],
      stateCookie,
      returnTo: parsed?.returnTo,
    };
  }

  function callback(input: {
    state?: string;
    cookie?: string;
    code?: string;
    error?: string;
    headers?: Record<string, string>;
  }) {
    const query: Record<string, string> = {};
    if (input.code !== undefined) query.code = input.code;
    if (input.state !== undefined) query.state = input.state;
    if (input.error !== undefined) query.error = input.error;
    let req = http().get('/api/auth/github/callback').query(query);
    if (input.cookie !== undefined) req = req.set('Cookie', input.cookie);
    if (input.headers) req = req.set(input.headers);
    return req.expect(302);
  }

  function sessionCookie(response: request.Response): string {
    const cookie = (response.get('Set-Cookie') ?? []).find((value) =>
      value.startsWith('sid='),
    );
    if (!cookie) throw new Error('The response set no session cookie');
    return cookie.split(';')[0];
  }

  function expectClearedStateCookie(response: request.Response): void {
    const cleared = (response.get('Set-Cookie') ?? []).find((value) =>
      value.startsWith(`${GITHUB_OAUTH_STATE_COOKIE}=;`),
    );
    expect(cleared).toBeDefined();
    expect(cleared).toMatch(/Path=\/api\/auth\/github/);
    expect(cleared).toMatch(/HttpOnly/i);
    expect(cleared).toMatch(/SameSite=Lax/i);
  }

  it('start redirects to GitHub with a short-lived httpOnly state cookie', async () => {
    const { response, location, state, stateCookie, returnTo } = await start(
      '/chats/42?tab=files#top',
    );

    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(location.searchParams.get('redirect_uri')).toBe(CALLBACK_URL);
    expect(returnTo).toBe('/chats/42?tab=files#top');
    expect(location.searchParams.get('scope')).toBe('offline_access');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(stateCookie).toMatch(/HttpOnly/i);
    expect(stateCookie).toMatch(/SameSite=Lax/i);
    expect(stateCookie).toMatch(/Path=\/api\/auth\/github/i);
    expect(stateCookie).toMatch(/Max-Age=600/i);
    // Local e2e runs over plain HTTP.
    expect(stateCookie).not.toMatch(/; Secure/i);
    const cookieState = stateCookie.split(';')[0];
    expect(cookieState).toContain(state);

    const unsafe = await start('https://evil.example/steal');
    expect(unsafe.returnTo).toBe('/');
    expect(unsafe.state).not.toBe(state);
  });

  it('uses __Host-github_oauth_state with Path=/ when the frontend is HTTPS', async () => {
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const originalGet = config.get.bind(config);
    vi.spyOn(config, 'get').mockImplementation(((
      key: string,
      ...rest: unknown[]
    ) =>
      key === 'CORS_ORIGIN'
        ? 'https://app.example.test'
        : (originalGet as (...args: unknown[]) => unknown)(
            key,
            ...rest,
          )) as ConfigService<Env, true>['get']);

    const response = await http().get('/api/auth/github').expect(302);
    const cookies = response.get('Set-Cookie') ?? [];
    const stateCookie = cookies.find((cookie) =>
      cookie.startsWith(`${GITHUB_OAUTH_STATE_HOST_COOKIE}=`),
    );
    if (!stateCookie) throw new Error('The start route set no __Host cookie');
    expect(stateCookie).toMatch(/; Secure/i);
    expect(stateCookie).toMatch(/; HttpOnly/i);
    expect(stateCookie).toMatch(/; Path=\/(?:;|$)/i);
    expect(stateCookie).toMatch(/; SameSite=Lax/i);
    const pair = stateCookie.split(';')[0];
    const state = parseOAuthState(
      pair.slice(`${GITHUB_OAUTH_STATE_HOST_COOKIE}=`.length),
    )?.state;
    expect(state).toBeDefined();

    const denied = await callback({
      error: 'access_denied',
      state,
      cookie: pair,
    });
    expect(denied.headers.location).toBe(
      'https://app.example.test/login?error=access_denied',
    );
    const cleared = (denied.get('Set-Cookie') ?? []).find((cookie) =>
      cookie.startsWith(`${GITHUB_OAUTH_STATE_HOST_COOKIE}=;`),
    );
    expect(cleared).toMatch(/; Path=\/(?:;|$)/i);
    expect(cleared).toMatch(/; Secure/i);
  });

  it('start answers oauth_failed without a cookie when GitHub is not configured', async () => {
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const originalGet = config.get.bind(config);
    vi.spyOn(config, 'get').mockImplementation(((
      key: string,
      ...rest: unknown[]
    ) =>
      key === 'GITHUB_CLIENT_ID' || key === 'GITHUB_CLIENT_SECRET'
        ? undefined
        : (originalGet as (...args: unknown[]) => unknown)(
            key,
            ...rest,
          )) as ConfigService<Env, true>['get']);
    const { fetchMock } = mockGithub();

    const response = await http().get('/api/auth/github').expect(302);

    expect(response.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expect(response.get('Set-Cookie')).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('links a GitHub account to the signed-in user through /link and /link/callback and keeps the same session', async () => {
    const email = newEmail('link');
    const passwordHash = `hash-${randomUUID()}`;
    const [existing] = await db
      .insert(users)
      .values({
        email,
        name: 'Existing Linked User',
        passwordHash,
        emailVerifiedAt: new Date(),
      })
      .returning({ id: users.id });
    const issued = await app.get(SessionService).create(existing.id);
    const sessionCookieHeader = issued.cookie.split(';')[0];
    const githubId = uniqueGithubId();
    const { fetchMock, calls } = mockGithub({
      profile: { id: githubId, login: 'linked-octocat', name: 'Other Name' },
    });

    const started = await http()
      .get('/api/auth/github/link')
      .query({ returnTo: '/settings/github?tab=connection' })
      .set('Cookie', sessionCookieHeader)
      .expect(302);
    expect(started.headers['cache-control']).toBe('no-store');
    const authorize = new URL(started.headers.location);
    expect(authorize.origin + authorize.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    expect(authorize.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(authorize.searchParams.get('scope')).toBe('offline_access');
    expect(authorize.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3001/api/auth/github/link/callback',
    );
    const state = authorize.searchParams.get('state');
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stateCookie = (started.get('Set-Cookie') ?? []).find((cookie) =>
      cookie.startsWith(`${GITHUB_LINK_OAUTH_STATE_COOKIE}=`),
    );
    if (!stateCookie) throw new Error('The link route set no state cookie');
    expect(stateCookie).toMatch(/HttpOnly/i);
    expect(stateCookie).toMatch(/SameSite=Lax/i);
    expect(stateCookie).toMatch(/Path=\/api\/auth\/github/i);
    expect(stateCookie).toMatch(/Max-Age=600/i);
    const statePair = stateCookie.split(';')[0];
    const parsed = parseOAuthState(
      statePair.slice(`${GITHUB_LINK_OAUTH_STATE_COOKIE}=`.length),
    );
    expect(parsed).toEqual({
      state,
      returnTo: '/settings/github?tab=connection',
    });

    const linked = await http()
      .get('/api/auth/github/link/callback')
      .query({ code: CODE, state })
      .set('Cookie', `${sessionCookieHeader}; ${statePair}`)
      .expect(302);
    expect(linked.headers['cache-control']).toBe('no-store');
    const result = new URL(linked.headers.location);
    expect(result.origin + result.pathname).toBe(`${FRONTEND}/settings/github`);
    expect(result.searchParams.get('tab')).toBe('connection');
    expect(result.searchParams.get('github')).toBe('connected');
    const cleared = (linked.get('Set-Cookie') ?? []).find((cookie) =>
      cookie.startsWith(`${GITHUB_LINK_OAUTH_STATE_COOKIE}=;`),
    );
    expect(cleared).toBeDefined();
    expect(cleared).toMatch(/Path=\/api\/auth\/github/i);
    expect(cleared).toMatch(/HttpOnly/i);
    expect(
      (linked.get('Set-Cookie') ?? []).filter((cookie) =>
        cookie.startsWith('sid='),
      ),
    ).toEqual([]);

    // The browser keeps the same session and the same signed-in user.
    const me = await http()
      .get('/api/auth/me')
      .set('Cookie', sessionCookieHeader)
      .expect(200);
    expect(me.body).toStrictEqual({
      id: existing.id,
      email,
      name: 'Existing Linked User',
    });
    const sessionRows = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, existing.id));
    expect(sessionRows).toEqual([{ id: issued.session.id }]);
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, existing.id));
    expect(user).toMatchObject({
      email,
      name: 'Existing Linked User',
      passwordHash,
    });

    const links = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, existing.id));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      githubId: String(githubId),
      login: 'linked-octocat',
    });
    expect(links[0].accessTokenEncrypted).toMatch(/^v1\./);
    expect(links[0].refreshTokenEncrypted).toMatch(/^v1\./);
    expect(links[0].accessTokenEncrypted).not.toContain(ACCESS_TOKEN);
    expect(linked.text).not.toContain(ACCESS_TOKEN);
    expect(linked.text).not.toContain(CODE);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(calls.map((call) => call.url)).toEqual([
      'https://github.com/login/oauth/access_token',
      'https://api.github.com/user',
    ]);
    const tokenBody = new URLSearchParams(calls[0].init.body as string);
    expect(tokenBody.get('code')).toBe(CODE);
    expect(tokenBody.get('redirect_uri')).toBe(
      'http://localhost:3001/api/auth/github/link/callback',
    );
    expect(calls[1].init.headers).toMatchObject({
      Authorization: `Bearer ${ACCESS_TOKEN}`,
    });
  });

  it('unlinks the current user GitHub account, keeps the session and leaves other users links', async () => {
    const current = await createSessionUser('unlink-current');
    const other = await createSessionUser('unlink-other');
    const githubId = String(uniqueGithubId());
    const otherGithubId = String(uniqueGithubId());
    await db.insert(userGithubAccounts).values([
      { userId: current.id, githubId, login: 'current-github' },
      { userId: other.id, githubId: otherGithubId, login: 'other-github' },
    ]);

    const unlinked = await http()
      .delete('/api/auth/github/link')
      .set('Cookie', current.cookie)
      .expect(204);
    expect(unlinked.text).not.toContain('current-github');
    expect(unlinked.text).not.toContain(githubId);

    const me = await http()
      .get('/api/auth/me')
      .set('Cookie', current.cookie)
      .expect(200);
    expect(me.body).toMatchObject({ id: current.id, email: current.email });

    const currentRows = await db
      .select({ userId: userGithubAccounts.userId })
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, current.id));
    expect(currentRows).toEqual([]);
    const otherRows = await db
      .select({
        userId: userGithubAccounts.userId,
        githubId: userGithubAccounts.githubId,
      })
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, other.id));
    expect(otherRows).toEqual([{ userId: other.id, githubId: otherGithubId }]);

    // Repeating the request is idempotent.
    await http()
      .delete('/api/auth/github/link')
      .set('Cookie', current.cookie)
      .expect(204);
  });

  it('returns account_linked_elsewhere when the GitHub account belongs to another user', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const owner = await createSessionUser('link-owner');
    const current = await createSessionUser('link-current');
    const linkedGithubId = uniqueGithubId();
    await db.insert(userGithubAccounts).values({
      userId: owner.id,
      githubId: String(linkedGithubId),
      login: 'owner-github',
    });
    mockGithub({
      profile: {
        id: linkedGithubId,
        login: 'owner-github',
        name: 'Owner',
      },
    });
    const started = await startLink(current.cookie, '/settings/github');

    const response = await http()
      .get('/api/auth/github/link/callback')
      .query({ code: CODE, state: started.state })
      .set('Cookie', `${current.cookie}; ${started.stateCookiePair}`)
      .expect(302);

    expect(response.headers.location).toBe(
      `${FRONTEND}/settings/github?github=account_linked_elsewhere`,
    );
    const currentRows = await db
      .select({ userId: userGithubAccounts.userId })
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, current.id));
    expect(currentRows).toEqual([]);
  });

  it('returns another_account_linked when the current user already has another GitHub account', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const current = await createSessionUser('link-has-other');
    const existingGithubId = uniqueGithubId();
    await db.insert(userGithubAccounts).values({
      userId: current.id,
      githubId: String(existingGithubId),
      login: 'old-github',
    });
    mockGithub({
      profile: {
        id: uniqueGithubId(),
        login: 'new-github',
        name: 'New GitHub',
      },
    });
    const started = await startLink(current.cookie, '/settings/github');

    const response = await http()
      .get('/api/auth/github/link/callback')
      .query({ code: CODE, state: started.state })
      .set('Cookie', `${current.cookie}; ${started.stateCookiePair}`)
      .expect(302);

    expect(response.headers.location).toBe(
      `${FRONTEND}/settings/github?github=another_account_linked`,
    );
    const rows = await db
      .select({
        githubId: userGithubAccounts.githubId,
        login: userGithubAccounts.login,
      })
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, current.id));
    expect(rows).toEqual([
      { githubId: String(existingGithubId), login: 'old-github' },
    ]);
  });

  it('relinks the same GitHub account for the current user and updates its login', async () => {
    const current = await createSessionUser('relink-same');
    const githubId = uniqueGithubId();
    await db.insert(userGithubAccounts).values({
      userId: current.id,
      githubId: String(githubId),
      login: 'old-login',
    });
    mockGithub({
      profile: {
        id: githubId,
        login: 'new-login',
        name: 'New Login',
      },
    });
    const started = await startLink(current.cookie, '/settings/github');

    const response = await http()
      .get('/api/auth/github/link/callback')
      .query({ code: CODE, state: started.state })
      .set('Cookie', `${current.cookie}; ${started.stateCookiePair}`)
      .expect(302);

    expect(response.headers.location).toBe(
      `${FRONTEND}/settings/github?github=connected`,
    );
    const rows = await db
      .select({
        githubId: userGithubAccounts.githubId,
        login: userGithubAccounts.login,
      })
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, current.id));
    expect(rows).toEqual([{ githubId: String(githubId), login: 'new-login' }]);
  });

  it('first sign-in creates a verified passwordless user and starts a session', async () => {
    const email = newEmail('new');
    const githubId = uniqueGithubId();
    const { fetchMock, calls } = mockGithub({
      profile: { id: githubId, login: 'octocat', name: ' Octo Cat ' },
      emails: [{ email, primary: true, verified: true }],
    });
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const started = await start('/chats/42?tab=files#top');
    const response = await callback({
      code: CODE,
      state: started.state,
      cookie: started.cookie,
    });

    expect(response.headers.location).toBe(
      `${FRONTEND}/chats/42?tab=files#top`,
    );
    expect(response.headers['cache-control']).toBe('no-store');
    expectClearedStateCookie(response);
    const cookie = sessionCookie(response);

    const me = await http()
      .get('/api/auth/me')
      .set('Cookie', cookie)
      .expect(200);
    expect(me.body).toStrictEqual({
      id: expect.any(String),
      email,
      name: 'Octo Cat',
    });

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, me.body.id));
    expect(user).toMatchObject({
      email,
      name: 'Octo Cat',
      passwordHash: null,
    });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);

    const links = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, me.body.id));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      githubId: String(githubId),
      login: 'octocat',
    });
    expect(links[0].accessTokenEncrypted).toMatch(/^v1\./);
    expect(links[0].refreshTokenEncrypted).toMatch(/^v1\./);
    expect(links[0].accessTokenEncrypted).not.toContain(ACCESS_TOKEN);
    expect(links[0].accessTokenExpiresAt).toBeInstanceOf(Date);
    expect(links[0].refreshTokenExpiresAt).toBeInstanceOf(Date);
    expect(links[0].tokenUpdatedAt).toBeInstanceOf(Date);

    // Three server-side calls: token exchange, /user and /user/emails.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(calls.map((call) => call.url)).toEqual([
      'https://github.com/login/oauth/access_token',
      'https://api.github.com/user',
      'https://api.github.com/user/emails',
    ]);
    const tokenRequest = calls[0].init;
    expect(tokenRequest.method).toBe('POST');
    expect(tokenRequest.headers).toMatchObject({
      Accept: 'application/json',
    });
    const tokenBody = new URLSearchParams(tokenRequest.body as string);
    expect(tokenBody.get('client_id')).toBe(CLIENT_ID);
    expect(tokenBody.get('client_secret')).toBe(CLIENT_SECRET);
    expect(tokenBody.get('code')).toBe(CODE);
    expect(tokenBody.get('redirect_uri')).toBe(CALLBACK_URL);
    for (const apiCall of calls.slice(1)) {
      expect(apiCall.init.headers).toMatchObject({
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${ACCESS_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      });
    }

    // Nothing secret is echoed back or logged.
    expect(response.text).not.toContain(ACCESS_TOKEN);
    expect(response.text).not.toContain(CODE);
    expect(response.text).not.toContain(CLIENT_SECRET);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(ACCESS_TOKEN);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CODE);

    // The state is one-time on the server too: a second callback with the same
    // state and even the same copied cookie fails and signs in nobody.
    const replay = await callback({
      code: CODE,
      state: started.state,
      cookie: started.cookie,
    });
    const replayUrl = new URL(replay.headers.location);
    expect(replayUrl.origin + replayUrl.pathname).toBe(`${FRONTEND}/login`);
    expect(replayUrl.searchParams.get('error')).toBe('oauth_failed');
    expect(replayUrl.searchParams.get('returnTo')).toBe(
      '/chats/42?tab=files#top',
    );
    expect(replay.get('Set-Cookie') ?? []).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^sid=/)]),
    );
    expectClearedStateCookie(replay);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('derives the callback URL from the proxying browser origin', async () => {
    const email = newEmail('proxy');
    const { calls } = mockGithub({
      profile: { id: uniqueGithubId(), login: 'octocat', name: 'Octo Cat' },
      emails: [{ email, primary: true, verified: true }],
    });
    const proxyHeaders = { 'X-Forwarded-Host': 'localhost:3000' };

    const started = await start('/chats', proxyHeaders);
    expect(started.location.searchParams.get('redirect_uri')).toBe(
      `${FRONTEND}/api/auth/github/callback`,
    );

    const response = await callback({
      code: CODE,
      state: started.state,
      cookie: started.cookie,
      headers: proxyHeaders,
    });
    expect(response.headers.location).toBe(`${FRONTEND}/chats`);
    expectClearedStateCookie(response);
    expect(sessionCookie(response)).toMatch(/^sid=/);
    const tokenBody = new URLSearchParams(calls[0].init.body as string);
    expect(tokenBody.get('redirect_uri')).toBe(
      `${FRONTEND}/api/auth/github/callback`,
    );
  });

  it('signs in by github_id even when the GitHub email changed', async () => {
    const firstEmail = newEmail('first');
    const secondEmail = newEmail('second');
    const githubId = uniqueGithubId();

    mockGithub({
      profile: { id: githubId, login: 'octocat', name: 'Octo Cat' },
      emails: [{ email: firstEmail, primary: true, verified: true }],
    });
    const firstStart = await start();
    const first = await callback({
      code: CODE,
      state: firstStart.state,
      cookie: firstStart.cookie,
    });
    const firstMe = await http()
      .get('/api/auth/me')
      .set('Cookie', sessionCookie(first))
      .expect(200);

    mockGithub({
      profile: { id: githubId, login: 'octocat-renamed', name: 'Octo' },
      emails: [{ email: secondEmail, primary: true, verified: true }],
    });
    const secondStart = await start('/inbox');
    const second = await callback({
      code: CODE,
      state: secondStart.state,
      cookie: secondStart.cookie,
    });

    expect(second.headers.location).toBe(`${FRONTEND}/inbox`);
    const secondMe = await http()
      .get('/api/auth/me')
      .set('Cookie', sessionCookie(second))
      .expect(200);
    expect(secondMe.body).toStrictEqual(firstMe.body);
    expect(secondMe.body.email).toBe(firstEmail);

    const bySecondEmail = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, secondEmail));
    expect(bySecondEmail).toEqual([]);
  });

  it('links a GitHub account to an existing verified user by the verified primary email and keeps the password', async () => {
    const email = newEmail('existing');
    const password = `pw-${randomUUID()}`;
    const passwords = app.get(PasswordHasher);
    const passwordHash = await passwords.hash(password);
    const [existing] = await db
      .insert(users)
      .values({
        email,
        name: 'Existing Name',
        passwordHash,
        emailVerifiedAt: new Date(),
      })
      .returning({ id: users.id, emailVerifiedAt: users.emailVerifiedAt });
    const githubId = uniqueGithubId();

    mockGithub({
      profile: { id: githubId, login: 'octocat', name: 'GitHub Name' },
      emails: [
        { email: newEmail('other'), primary: false, verified: true },
        { email: `  ${email.toUpperCase()} `, primary: true, verified: true },
      ],
    });
    const started = await start();
    const response = await callback({
      code: CODE,
      state: started.state,
      cookie: started.cookie,
    });

    const me = await http()
      .get('/api/auth/me')
      .set('Cookie', sessionCookie(response))
      .expect(200);
    expect(me.body).toStrictEqual({
      id: existing.id,
      email,
      name: 'Existing Name',
    });

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, existing.id));
    expect(user.passwordHash).toBe(passwordHash);
    expect(user.emailVerifiedAt?.getTime()).toBe(
      existing.emailVerifiedAt?.getTime(),
    );
    const links = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, existing.id));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      githubId: String(githubId),
      login: 'octocat',
    });
    expect(links[0].accessTokenEncrypted).toMatch(/^v1\./);
    expect(links[0].refreshTokenEncrypted).toMatch(/^v1\./);
    expect(links[0].accessTokenEncrypted).not.toContain(ACCESS_TOKEN);
    expect(links[0].accessTokenExpiresAt).toBeInstanceOf(Date);
    expect(links[0].refreshTokenExpiresAt).toBeInstanceOf(Date);
    expect(links[0].tokenUpdatedAt).toBeInstanceOf(Date);

    await http().post('/api/auth/login').send({ email, password }).expect(200);
  });

  it('does not link by a verified secondary address when the primary email is unverified', async () => {
    const email = newEmail('secondary');
    const [existing] = await db
      .insert(users)
      .values({
        email,
        name: 'Existing',
        emailVerifiedAt: new Date(),
      })
      .returning({ id: users.id });
    mockGithub({
      profile: { id: uniqueGithubId(), login: 'octocat', name: 'GitHub Name' },
      emails: [
        { email: newEmail('primary'), primary: true, verified: false },
        { email, primary: false, verified: true },
      ],
    });

    const started = await start();
    const response = await callback({
      code: CODE,
      state: started.state,
      cookie: started.cookie,
    });

    expect(response.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expectClearedStateCookie(response);
    expect(
      (response.get('Set-Cookie') ?? []).filter((cookie) =>
        cookie.startsWith('sid='),
      ),
    ).toEqual([]);
    const links = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, existing.id));
    expect(links).toEqual([]);
  });

  it('links and signs in one user when the same GitHub account arrives concurrently', async () => {
    const email = newEmail('race-same');
    const githubId = uniqueGithubId();
    const accounts = app.get(GithubAccountsService);
    const identity = {
      githubId: String(githubId),
      login: 'octocat',
      name: 'Octo Cat',
      email,
    };

    const results = await Promise.all([
      accounts.findOrCreateLinked(identity),
      accounts.findOrCreateLinked(identity),
    ]);

    expect(results[0].id).toBe(results[1].id);
    const userRows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    expect(userRows).toHaveLength(1);
    const links = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, userRows[0].id));
    expect(links).toHaveLength(1);
    expect(links[0].githubId).toBe(String(githubId));
  });

  it('refuses one of two concurrent different GitHub accounts for the same email', async () => {
    const email = newEmail('race-diff');
    const accounts = app.get(GithubAccountsService);
    const identity = {
      login: 'octocat',
      name: 'Octo Cat',
      email,
    };

    const results = await Promise.allSettled([
      accounts.findOrCreateLinked({
        ...identity,
        githubId: String(uniqueGithubId()),
      }),
      accounts.findOrCreateLinked({
        ...identity,
        githubId: String(uniqueGithubId()),
      }),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toBeDefined();
    expect(rejected?.reason).toBeInstanceOf(GithubAccountLinkError);
    const userRows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    expect(userRows).toHaveLength(1);
    const links = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, userRows[0].id));
    expect(links).toHaveLength(1);
  });

  it('takes over an unverified account when GitHub proves the email', async () => {
    const email = newEmail('unverified');
    const passwordHash = await app.get(PasswordHasher).hash('old-password');
    const [pending] = await db
      .insert(users)
      .values({ email, name: 'Old Name', passwordHash })
      .returning({ id: users.id });
    await db.insert(emailVerificationCodes).values({
      userId: pending.id,
      codeHash: 'a'.repeat(64),
      expiresAt: new Date(Date.now() + 10 * 60_000),
      sentAt: new Date(),
    });
    const githubId = uniqueGithubId();
    mockGithub({
      profile: { id: githubId, login: 'octocat', name: 'GitHub Name' },
      emails: [{ email, primary: true, verified: true }],
    });

    const started = await start();
    const response = await callback({
      code: CODE,
      state: started.state,
      cookie: started.cookie,
    });

    const me = await http()
      .get('/api/auth/me')
      .set('Cookie', sessionCookie(response))
      .expect(200);
    expect(me.body).toStrictEqual({
      id: pending.id,
      email,
      name: 'GitHub Name',
    });

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, pending.id));
    expect(user.name).toBe('GitHub Name');
    expect(user.passwordHash).toBeNull();
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    const codes = await db
      .select()
      .from(emailVerificationCodes)
      .where(eq(emailVerificationCodes.userId, pending.id));
    expect(codes).toEqual([]);
    const links = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, pending.id));
    expect(links).toHaveLength(1);
    expect(links[0].githubId).toBe(String(githubId));

    await http()
      .post('/api/auth/login')
      .send({ email, password: 'old-password' })
      .expect(401);
  });

  it('refuses a second GitHub account for a user that already has one linked', async () => {
    const email = newEmail('already-linked');
    const [existing] = await db
      .insert(users)
      .values({
        email,
        name: 'Existing',
        emailVerifiedAt: new Date(),
      })
      .returning({ id: users.id });
    await db.insert(userGithubAccounts).values({
      userId: existing.id,
      githubId: String(uniqueGithubId()),
      login: 'old-login',
    });
    const githubId = uniqueGithubId();
    mockGithub({
      profile: { id: githubId, login: 'new-login', name: 'Other' },
      emails: [{ email, primary: true, verified: true }],
    });
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const started = await start();
    const response = await callback({
      code: CODE,
      state: started.state,
      cookie: started.cookie,
    });

    expect(response.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expectClearedStateCookie(response);
    expect(
      (response.get('Set-Cookie') ?? []).filter((cookie) =>
        cookie.startsWith('sid='),
      ),
    ).toEqual([]);
    const links = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, existing.id));
    expect(links).toHaveLength(1);
    expect(links[0].githubId).not.toBe(String(githubId));
    expect(JSON.stringify(warn.mock.calls)).toContain('GitHub sign-in failed');
  });

  it('returns access_denied with returnTo when the person refuses and consumes the state', async () => {
    const { fetchMock } = mockGithub();
    const started = await start('/chats/42');

    const denied = await callback({
      error: 'access_denied',
      state: started.state,
      cookie: started.cookie,
    });

    const deniedUrl = new URL(denied.headers.location);
    expect(deniedUrl.origin + deniedUrl.pathname).toBe(`${FRONTEND}/login`);
    expect(deniedUrl.searchParams.get('error')).toBe('access_denied');
    expect(deniedUrl.searchParams.get('returnTo')).toBe('/chats/42');
    expectClearedStateCookie(denied);
    expect(
      (denied.get('Set-Cookie') ?? []).filter((cookie) =>
        cookie.startsWith('sid='),
      ),
    ).toEqual([]);

    // Cancel uses the state up: repeating the callback with the same cookie
    // is rejected as a reused state.
    const replay = await callback({
      error: 'access_denied',
      state: started.state,
      cookie: started.cookie,
    });
    const replayUrl = new URL(replay.headers.location);
    expect(replayUrl.searchParams.get('error')).toBe('oauth_failed');
    expect(replayUrl.searchParams.get('returnTo')).toBe('/chats/42');
    expectClearedStateCookie(replay);

    const mismatched = await callback({
      error: 'access_denied',
      state: 'b'.repeat(43),
      cookie: started.cookie,
    });
    expect(mismatched.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails the callback without a state cookie, code or verified email', async () => {
    const noCookie = await callback({ code: CODE, state: 'a'.repeat(43) });
    expect(noCookie.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expectClearedStateCookie(noCookie);

    const { fetchMock } = mockGithub();
    const startedNoCode = await start();
    const noCode = await callback({
      state: startedNoCode.state,
      cookie: startedNoCode.cookie,
    });
    expect(noCode.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    const email = newEmail('no-verified');
    mockGithub({
      emails: [
        { email, primary: true, verified: false },
        { email: newEmail('also-unverified'), primary: false, verified: false },
      ],
    });
    const started = await start();
    const noEmail = await callback({
      code: CODE,
      state: started.state,
      cookie: started.cookie,
    });
    expect(noEmail.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expect(
      (noEmail.get('Set-Cookie') ?? []).filter((cookie) =>
        cookie.startsWith('sid='),
      ),
    ).toEqual([]);
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    expect(rows).toEqual([]);
  });

  it('fails safely on GitHub errors and never logs the code, token or secret', async () => {
    const logged: string[] = [];
    const capture = (...args: unknown[]) => {
      logged.push(args.map((value) => inspect(value, { depth: 5 })).join(' '));
    };
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(capture);
    const email = newEmail('github-fail');

    mockGithub({
      tokenStatus: 500,
      tokenBody: { error: 'server_error' },
      emails: [{ email, primary: true, verified: true }],
    });
    const failedToken = await start();
    const tokenResponse = await callback({
      code: CODE,
      state: failedToken.state,
      cookie: failedToken.cookie,
    });
    expect(tokenResponse.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expect(tokenResponse.text).not.toContain(ACCESS_TOKEN);
    expect(tokenResponse.text).not.toContain(CODE);
    expect(logged.join('\n')).toContain(
      'GitHub sign-in failed: GitHub token exchange failed with 500',
    );

    mockGithub({
      userStatus: 401,
      emails: [{ email, primary: true, verified: true }],
    });
    const failedUser = await start();
    const userResponse = await callback({
      code: CODE,
      state: failedUser.state,
      cookie: failedUser.cookie,
    });
    expect(userResponse.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expect(logged.join('\n')).toContain(
      'GitHub sign-in failed: GitHub user request failed with 401',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error(`network ${ACCESS_TOKEN} ${CODE}`)),
    );
    const network = await start();
    const networkResponse = await callback({
      code: CODE,
      state: network.state,
      cookie: network.cookie,
    });
    expect(networkResponse.headers.location).toBe(
      `${FRONTEND}/login?error=oauth_failed`,
    );
    expect(logged.join('\n')).toContain(
      'GitHub sign-in failed: GitHub token exchange request failed',
    );

    const allLogs = logged.join('\n');
    for (const secret of [CODE, ACCESS_TOKEN, CLIENT_SECRET]) {
      expect(allLogs).not.toContain(secret);
    }
    expect(warn).toHaveBeenCalled();

    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    expect(rows).toEqual([]);
  });
});
