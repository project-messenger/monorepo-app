import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';

// Register, login and logout through the endpoints, with real users and
// cookies. Needs PostgreSQL with migrations applied (`pnpm infra:up`,
// `pnpm --filter api db:migrate`). Every test registers its own email, so
// files running in parallel don't clash.
describe('Register, login, logout (e2e, PostgreSQL)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const emails: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // The production cost (logN 17) is ~100 ms per check; tests don't need it.
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());
  });

  afterAll(async () => {
    // Sessions go with their users (ON DELETE CASCADE).
    if (emails.length > 0) {
      await db.delete(users).where(inArray(users.email, emails));
    }
    await app.close();
  });

  function newAccount() {
    const email = `flow-${randomUUID()}@example.test`;
    emails.push(email);
    return { name: 'Ann', email, password: 'secret-123' };
  }

  /** The session cookie a response set, as `name=value` for a Cookie header. */
  function sessionCookie(response: request.Response): string {
    const setCookie = response.get('Set-Cookie') ?? [];
    const cookie = setCookie.find((c) => c.startsWith('__Host-sid='));
    if (!cookie) throw new Error('The response set no session cookie');
    return cookie.split(';')[0];
  }

  const http = () => request(app.getHttpServer());
  const me = (cookie: string) =>
    http().get('/api/auth/me').set('Cookie', cookie);

  it('register creates the user and signs them in', async () => {
    const account = newAccount();

    const response = await http()
      .post('/api/auth/register')
      .send(account)
      .expect(201);

    expect(response.body).toStrictEqual({
      id: expect.any(String),
      email: account.email,
      name: account.name,
    });
    const { body } = await me(sessionCookie(response)).expect(200);
    expect(body).toStrictEqual(response.body);
  });

  it('register stores the email normalized', async () => {
    const account = newAccount();

    const response = await http()
      .post('/api/auth/register')
      .send({ ...account, email: `  ${account.email.toUpperCase()} ` })
      .expect(201);

    expect(response.body.email).toBe(account.email);
    const [row] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, response.body.id));
    expect(row.email).toBe(account.email);
  });

  it('login signs in with the registered password', async () => {
    const account = newAccount();
    const registered = await http()
      .post('/api/auth/register')
      .send(account)
      .expect(201);

    const response = await http()
      .post('/api/auth/login')
      .send({ email: account.email, password: account.password })
      .expect(200);

    expect(response.body).toStrictEqual(registered.body);
    await me(sessionCookie(response)).expect(200);
  });

  it('login replaces the session the browser already had', async () => {
    // Session fixation defence in SignInService: the old cookie stops working.
    const account = newAccount();
    const registered = await http()
      .post('/api/auth/register')
      .send(account)
      .expect(201);
    const oldCookie = sessionCookie(registered);

    const response = await http()
      .post('/api/auth/login')
      .set('Cookie', oldCookie)
      .send({ email: account.email, password: account.password })
      .expect(200);

    await me(oldCookie).expect(401);
    await me(sessionCookie(response)).expect(200);
  });

  it('logout ends the session and clears the cookie', async () => {
    const registered = await http()
      .post('/api/auth/register')
      .send(newAccount())
      .expect(201);
    const cookie = sessionCookie(registered);

    const response = await http()
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .expect(204);

    expect(response.get('Set-Cookie')).toEqual([
      expect.stringMatching(/^__Host-sid=;.*Max-Age=0/),
    ]);
    // The old cookie is dead on the server too, not only in this browser.
    await me(cookie).expect(401);
  });
});
