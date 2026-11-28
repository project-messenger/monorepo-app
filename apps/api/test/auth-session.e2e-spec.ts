import { randomUUID } from 'node:crypto';
import { SessionService, type IssuedSession } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import { sessions } from './../src/auth/sessions.table.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';

// Signing in by session cookie, end to end: cookie → SessionService →
// DrizzleSessionStore → SessionAuth → @CurrentUser(). Needs PostgreSQL with
// migrations applied (`pnpm infra:up`, `pnpm --filter api db:migrate`).
// Sessions are made with SessionService directly, so a test can age them;
// signing in through the endpoints: test/auth-flow.e2e-spec.ts.
describe('Session cookie (e2e, PostgreSQL)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  let app: INestApplication<App>;
  let db: Database;
  let sessionService: SessionService;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());
    sessionService = app.get(SessionService);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await app.close();
  });

  async function createUser() {
    const [user] = await db
      .insert(users)
      .values({
        email: `session-${randomUUID()}@example.test`,
        name: 'Session Test',
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id, email: users.email, name: users.name });
    createdUserIds.push(user.id);
    return user;
  }

  /** `name=value` for the Cookie header, from the Set-Cookie value. */
  function cookieHeader(issued: IssuedSession): string {
    return issued.cookie.split(';')[0];
  }

  function me(cookie?: string) {
    const req = request(app.getHttpServer()).get('/api/auth/me');
    return cookie ? req.set('Cookie', cookie) : req;
  }

  it('GET /api/auth/me returns the signed-in user, without the password hash', async () => {
    const user = await createUser();
    const issued = await sessionService.create(user.id);

    const response = await me(cookieHeader(issued)).expect(200);

    expect(response.body).toStrictEqual(user);
  });

  it('sets an httpOnly Secure cookie', async () => {
    const issued = await sessionService.create((await createUser()).id);

    // `sid`, not `__Host-sid`: e2e runs with the dev CORS_ORIGIN (http://),
    // see src/auth/session-cookie.ts.
    expect(issued.cookie).toMatch(/^sid=/);
    expect(issued.cookie).toMatch(/; HttpOnly/i);
    expect(issued.cookie).toMatch(/; Secure/i);
    expect(issued.cookie).toMatch(/; Path=\//i);
  });

  it('stores a hash of the token, never the token', async () => {
    const issued = await sessionService.create((await createUser()).id);

    const [row] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.id, issued.session.id));
    expect(row).toBeDefined();
    expect(row.id).not.toBe(issued.token);
    const byToken = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.id, issued.token));
    expect(byToken).toEqual([]);
  });

  it('gives a session 30 days from sign-in (ADR-0013)', async () => {
    const { session } = await sessionService.create((await createUser()).id);

    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBe(
      30 * DAY,
    );
  });

  describe('idle timeout of 7 days (ADR-0013)', () => {
    async function sessionIdleFor(days: number) {
      const issued = await sessionService.create((await createUser()).id);
      await db
        .update(sessions)
        .set({ lastActiveAt: new Date(Date.now() - days * DAY) })
        .where(eq(sessions.id, issued.session.id));
      return cookieHeader(issued);
    }

    it('keeps a session idle for 6 days', async () => {
      await me(await sessionIdleFor(6)).expect(200);
    });

    it('ends a session idle for more than 7 days', async () => {
      await me(await sessionIdleFor(7.01)).expect(401);
    });
  });

  it('answers an unknown cookie like a missing one', async () => {
    // The contract promises the frontend one code for "no live session".
    const response = await me(`sid=${randomUUID()}`).expect(401);

    expect(response.body).toMatchObject({ errorCode: 'missing_credentials' });
  });

  it('answers 401 once the user is deleted', async () => {
    const user = await createUser();
    const issued = await sessionService.create(user.id);

    await db.delete(users).where(eq(users.id, user.id));

    await me(cookieHeader(issued)).expect(401);
  });
});
