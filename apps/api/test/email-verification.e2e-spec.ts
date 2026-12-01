import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import { emailVerificationCodes as codes } from './../src/auth/email-verification-codes.table.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import { countMessages, findMessages, latestCode } from './mailpit.js';

// The email code rules of ADR-0017 against real PostgreSQL and Mailpit: the
// 60 s cooldown, 3 attempts, 15 min expiry, and who may set the password of
// an unverified account. Time is moved in the database (`sent_at`,
// `expires_at`) instead of waiting. Every test uses its own email.
describe('Email verification codes (e2e, PostgreSQL, Mailpit)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const emails: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication<INestApplication<App>>();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());
  });

  afterAll(async () => {
    // Codes go with their users (ON DELETE CASCADE).
    if (emails.length > 0) {
      await db.delete(users).where(inArray(users.email, emails));
    }
    await app.close();
  });

  function newAccount() {
    const email = `code-${randomUUID()}@example.test`;
    emails.push(email);
    return { name: 'Ann', email, password: `pw-${randomUUID()}` };
  }

  const http = () => request(app.getHttpServer());
  const register = (body: object) =>
    http().post('/api/auth/register').send(body);
  const verifyEmail = (body: object) =>
    http().post('/api/auth/verify-email').send(body);
  const resend = (email: string) =>
    http().post('/api/auth/verify-email/resend').send({ email });
  const login = (body: object) => http().post('/api/auth/login').send(body);

  /** Registers and returns the account with the code from its email. */
  async function registered() {
    const account = newAccount();
    await register(account).expect(202);
    const code = await latestCode(account.email);
    return { ...account, code };
  }

  /** A six-digit code that is not `code`. */
  const wrong = (code: string) =>
    `${(Number(code[0]) + 1) % 10}${code.slice(1)}`;

  async function codeRow(email: string) {
    const [row] = await db
      .select({ attempts: codes.attempts, codeHash: codes.codeHash })
      .from(codes)
      .innerJoin(users, eq(users.id, codes.userId))
      .where(eq(users.email, email));
    return row;
  }

  // Moves the code's times back, as if the time had passed.
  async function shiftCode(
    email: string,
    set: { sentAt?: SQL; expiresAt?: SQL },
  ) {
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    await db.update(codes).set(set).where(eq(codes.userId, user.id));
  }

  const longAgo = sql`now() - interval '61 seconds'`;

  describe('cooldown', () => {
    it('sends no second code within 60 s, whatever asks for it', async () => {
      const account = await registered();
      const before = await codeRow(account.email);

      await resend(account.email).expect(204);
      await register(account).expect(202);
      await login({ email: account.email, password: account.password }).expect(
        403,
      );

      expect(await countMessages(account.email)).toBe(1);
      expect(await codeRow(account.email)).toEqual(before);
    });

    it('sends one code when many requests come at once', async () => {
      const account = await registered();
      await shiftCode(account.email, { sentAt: longAgo });

      await Promise.all(
        Array.from({ length: 5 }, () => resend(account.email).expect(204)),
      );

      // findMessages waits for the second email; countMessages then checks
      // that no third one follows.
      await findMessages(account.email, 2);
      expect(await countMessages(account.email)).toBe(2);
    });

    it('replaces the code after 60 s: the old one stops working', async () => {
      const account = await registered();
      await shiftCode(account.email, { sentAt: longAgo });

      await resend(account.email).expect(204);
      const newCode = await latestCode(account.email, 2);

      const credentials = { email: account.email, password: account.password };
      // Skipped if the random new code happens to equal the old one.
      if (newCode !== account.code) {
        await verifyEmail({ ...credentials, code: account.code }).expect(400);
      }
      await verifyEmail({ ...credentials, code: newCode }).expect(200);
    });
  });

  describe('attempts', () => {
    it('gives three attempts, then code_expired even for the right code', async () => {
      const account = await registered();
      const credentials = { email: account.email, password: account.password };
      const bad = { ...credentials, code: wrong(account.code) };

      const first = await verifyEmail(bad).expect(400);
      await verifyEmail(bad).expect(400);
      const third = await verifyEmail(bad).expect(400);
      const right = await verifyEmail({
        ...credentials,
        code: account.code,
      }).expect(400);

      expect(first.body.errorCode).toBe('invalid_code');
      // The third wrong code spent the last attempt: ask for a new code.
      expect(third.body.errorCode).toBe('code_expired');
      expect(right.body.errorCode).toBe('code_expired');
      expect(right.get('Set-Cookie')).toBeUndefined();
    });

    it('counts no more than three attempts when they come at once', async () => {
      const account = await registered();
      const bad = {
        email: account.email,
        password: account.password,
        code: wrong(account.code),
      };

      await Promise.all(
        Array.from({ length: 6 }, () => verifyEmail(bad).expect(400)),
      );

      expect((await codeRow(account.email)).attempts).toBe(3);
    });

    it('spends no attempt on a wrong password', async () => {
      const account = await registered();

      const response = await verifyEmail({
        email: account.email,
        password: 'wrong-password',
        code: wrong(account.code),
      }).expect(401);

      expect(response.body.errorCode).toBe('invalid_credentials');
      expect((await codeRow(account.email)).attempts).toBe(0);
    });

    it('a new code brings three new attempts', async () => {
      const account = await registered();
      const credentials = { email: account.email, password: account.password };
      for (let i = 0; i < 3; i++) {
        await verifyEmail({ ...credentials, code: wrong(account.code) });
      }
      await shiftCode(account.email, { sentAt: longAgo });

      await resend(account.email).expect(204);
      const code = await latestCode(account.email, 2);

      await verifyEmail({ ...credentials, code }).expect(200);
    });
  });

  it('answers code_expired after 15 minutes', async () => {
    const account = await registered();
    await shiftCode(account.email, {
      expiresAt: sql`now() - interval '1 second'`,
    });

    const response = await verifyEmail({
      email: account.email,
      password: account.password,
      code: account.code,
    }).expect(400);

    expect(response.body.errorCode).toBe('code_expired');
    // Spent no attempt: there was no live code to try.
    expect((await codeRow(account.email)).attempts).toBe(0);
  });

  it('deletes the code once the email is verified', async () => {
    const account = await registered();

    await verifyEmail({
      email: account.email,
      password: account.password,
      code: account.code,
    }).expect(200);

    expect(await codeRow(account.email)).toBeUndefined();
  });

  it('verify-email on a verified account just signs in', async () => {
    const account = await registered();
    const credentials = { email: account.email, password: account.password };
    await verifyEmail({ ...credentials, code: account.code }).expect(200);

    // The button pressed twice: the code is gone, but that is not an error.
    const again = await verifyEmail({ ...credentials, code: account.code });

    expect(again.status).toBe(200);
    expect(again.get('Set-Cookie')).toEqual([expect.stringMatching(/^sid=/)]);
  });

  // Someone registers an email that isn't theirs, before its owner does. The
  // code goes to the owner's mailbox, and the owner's registration replaces
  // the name and the password: the other person's password never works.
  it('the owner registering later takes the account over', async () => {
    const owner = newAccount();
    await register({
      ...owner,
      name: 'Mallory',
      password: 'mallory-pw-1',
    }).expect(202);
    const code = await latestCode(owner.email);

    await register(owner).expect(202);
    const verified = await verifyEmail({
      email: owner.email,
      password: owner.password,
      code,
    }).expect(200);

    expect(verified.body.name).toBe(owner.name);
    await login({ email: owner.email, password: 'mallory-pw-1' }).expect(401);
    await login({ email: owner.email, password: owner.password }).expect(200);
  });

  it('resend answers 204 for unknown, unverified and verified emails', async () => {
    const account = await registered();
    await resend(`nobody-${randomUUID()}@example.test`).expect(204);
    await resend(account.email).expect(204);

    await verifyEmail({
      email: account.email,
      password: account.password,
      code: account.code,
    }).expect(200);
    await resend(account.email).expect(204);

    // Neither the cooldown nor the verified account let a second code out.
    expect(await countMessages(account.email)).toBe(1);
  });
});
