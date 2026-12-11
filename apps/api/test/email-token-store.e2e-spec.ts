import { randomUUID } from 'node:crypto';
import {
  AuthenticationStorage,
  type EmailTokenRecord,
} from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test, TestingModule } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import { AppModule } from './../src/app.module.js';
import { DrizzleEmailTokenStore } from './../src/auth/email-token.store.js';
import { emailTokens } from './../src/auth/email-tokens.table.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';

// The rules written on `EmailTokenStore` in the package types, against real
// PostgreSQL. The package's own contract suite (authenticationStoreContract)
// can't run here: it makes up user ids that are not in `users`, and the
// foreign key refuses them. Every test uses its own users.
describe('DrizzleEmailTokenStore (e2e, PostgreSQL)', () => {
  const HOUR = 60 * 60 * 1000;
  let moduleRef: TestingModule;
  let db: Database;
  let store: DrizzleEmailTokenStore;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    // AppModule only for the config and the database connection.
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    db = moduleRef.get<Database>(getDrizzleToken());
    store = new DrizzleEmailTokenStore(db, new AuthenticationStorage());
  });

  afterAll(async () => {
    // Tokens go with their users (ON DELETE CASCADE).
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await moduleRef.close();
  });

  async function createUser(): Promise<string> {
    const [user] = await db
      .insert(users)
      .values({ email: `tokens-${randomUUID()}@example.test`, name: 'Tokens' })
      .returning({ id: users.id });
    createdUserIds.push(user.id);
    return user.id;
  }

  function token(
    userId: string,
    overrides: Partial<EmailTokenRecord> = {},
  ): EmailTokenRecord {
    const now = Date.now();
    return {
      id: randomUUID(),
      purpose: 'password-reset',
      userId,
      email: 'ann@example.test',
      fingerprint: 'fp',
      createdAt: new Date(now),
      expiresAt: new Date(now + HOUR),
      ...overrides,
    };
  }

  const exists = async (id: string) =>
    (await db.select().from(emailTokens).where(eq(emailTokens.id, id))).length >
    0;

  it('gives a saved token back once, as it was saved', async () => {
    const record = token(await createUser());
    await store.saveEmailToken(record);

    expect(await store.consumeEmailToken(record.id, 'password-reset')).toEqual(
      record,
    );
    expect(
      await store.consumeEmailToken(record.id, 'password-reset'),
    ).toBeUndefined();
  });

  it('leaves out a missing fingerprint instead of giving null', async () => {
    const { fingerprint: _, ...record } = token(await createUser());
    await store.saveEmailToken(record);

    const consumed = await store.consumeEmailToken(record.id, 'password-reset');

    expect(consumed).toEqual(record);
    expect(consumed).not.toHaveProperty('fingerprint');
  });

  it('keeps a token when asked for another purpose', async () => {
    const record = token(await createUser());
    await store.saveEmailToken(record);

    expect(
      await store.consumeEmailToken(record.id, 'email-verification'),
    ).toBeUndefined();
    expect(await exists(record.id)).toBe(true);
  });

  it('gives a token to exactly one of several concurrent requests', async () => {
    const record = token(await createUser());
    await store.saveEmailToken(record);

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        store.consumeEmailToken(record.id, 'password-reset'),
      ),
    );

    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('deletes expired tokens when it saves a new one, of any user', async () => {
    const userId = await createUser();
    const now = Date.now();
    const expired = token(await createUser(), {
      createdAt: new Date(now - 2 * HOUR),
      expiresAt: new Date(now - HOUR),
    });
    // Expires exactly when the next one is created: gone too ("at or before").
    const expiringNow = token(userId, {
      createdAt: new Date(now - HOUR),
      expiresAt: new Date(now),
    });
    const live = token(userId, { expiresAt: new Date(now + 2 * HOUR) });
    await store.saveEmailToken(expired);
    await store.saveEmailToken(expiringNow);
    await store.saveEmailToken(live);

    await store.saveEmailToken(token(userId, { createdAt: new Date(now) }));

    expect(await exists(expired.id)).toBe(false);
    expect(await exists(expiringNow.id)).toBe(false);
    expect(await exists(live.id)).toBe(true);
  });

  it('deletes only the user’s tokens of the given purpose', async () => {
    const userId = await createUser();
    const reset = token(userId);
    const verification = token(userId, { purpose: 'email-verification' });
    const otherUser = token(await createUser());
    for (const record of [reset, verification, otherUser]) {
      await store.saveEmailToken(record);
    }

    await store.deleteUserEmailTokens(userId, 'password-reset');

    expect(await exists(reset.id)).toBe(false);
    expect(await exists(verification.id)).toBe(true);
    expect(await exists(otherUser.id)).toBe(true);
  });

  it('registers itself as the package’s email token store', () => {
    const storage = new AuthenticationStorage();
    const registered = new DrizzleEmailTokenStore(db, storage);

    expect(storage.emailTokens).toBe(registered);
  });
});
