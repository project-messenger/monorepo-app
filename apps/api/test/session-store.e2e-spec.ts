import { randomUUID } from 'node:crypto';
import {
  AuthenticationStorage,
  type SessionRecord,
} from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test, TestingModule } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import { AppModule } from './../src/app.module.js';
import {
  SessionEndings,
  type SessionEnded,
} from './../src/auth/session-endings.js';
import { DrizzleSessionStore } from './../src/auth/session.store.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';

// Needs PostgreSQL with migrations applied: `pnpm infra:up`, then
// `pnpm --filter api db:migrate`. Every test uses its own users and the real
// clock, so it doesn't clash with other e2e files running in parallel.
describe('DrizzleSessionStore (e2e, PostgreSQL)', () => {
  const HOUR = 60 * 60 * 1000;
  let moduleRef: TestingModule;
  let db: Database;
  let storage: AuthenticationStorage;
  let store: DrizzleSessionStore;
  let ended: SessionEnded[];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    // AppModule only for the config and the database connection.
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    db = moduleRef.get<Database>(getDrizzleToken());
  });

  beforeEach(() => {
    storage = new AuthenticationStorage();
    const endings = new SessionEndings();
    ended = [];
    endings.ended$.subscribe((e) => ended.push(e));
    store = new DrizzleSessionStore(db, storage, endings);
  });

  afterAll(async () => {
    // Sessions go with their users (ON DELETE CASCADE).
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await moduleRef.close();
  });

  async function createUser(): Promise<string> {
    const [user] = await db
      .insert(users)
      .values({ email: `store-${randomUUID()}@example.test`, name: 'Store' })
      .returning({ id: users.id });
    createdUserIds.push(user.id);
    return user.id;
  }

  function session(
    userId: string,
    overrides: Partial<SessionRecord> = {},
  ): SessionRecord {
    const now = Date.now();
    return {
      id: randomUUID(),
      userId,
      createdAt: new Date(now),
      expiresAt: new Date(now + 24 * HOUR),
      lastActiveAt: new Date(now),
      ...overrides,
    };
  }

  it('registers itself as the session store', () => {
    expect(storage.sessions).toBe(store);
  });

  it('returns a saved session with every field', async () => {
    const record = session(await createUser(), {
      mfa: 'pending',
      metadata: { userAgent: 'vitest', ip: '127.0.0.1' },
    });

    await store.createSession(record);

    expect(await store.getSession(record.id)).toStrictEqual(record);
  });

  it('leaves optional fields absent, not null', async () => {
    const record = session(await createUser());

    await store.createSession(record);

    // toStrictEqual fails on `mfa: null` or `mfa: undefined`.
    expect(await store.getSession(record.id)).toStrictEqual(record);
  });

  it('returns undefined for an unknown session', async () => {
    expect(await store.getSession(randomUUID())).toBeUndefined();
  });

  it('deletes expired sessions when it creates one', async () => {
    const userId = await createUser();
    const now = Date.now();
    const expired = session(userId, {
      createdAt: new Date(now - 2 * HOUR),
      lastActiveAt: new Date(now - 2 * HOUR),
      expiresAt: new Date(now - HOUR),
    });
    const alive = session(userId);
    await store.createSession(expired);
    await store.createSession(alive);

    await store.createSession(session(await createUser()));

    expect(await store.getSession(expired.id)).toBeUndefined();
    expect(await store.getSession(alive.id)).toBeDefined();
  });

  describe('touchSession', () => {
    it('moves lastActiveAt forward and changes nothing else', async () => {
      const record = session(await createUser());
      await store.createSession(record);
      const later = new Date(record.lastActiveAt.getTime() + HOUR);

      await store.touchSession(record.id, later);

      expect(await store.getSession(record.id)).toStrictEqual({
        ...record,
        lastActiveAt: later,
      });
    });

    it('never moves lastActiveAt back', async () => {
      const record = session(await createUser());
      await store.createSession(record);

      await store.touchSession(
        record.id,
        new Date(record.lastActiveAt.getTime() - HOUR),
      );

      expect((await store.getSession(record.id))?.lastActiveAt).toEqual(
        record.lastActiveAt,
      );
    });

    it('does not bring a deleted session back', async () => {
      const record = session(await createUser());
      await store.createSession(record);
      await store.deleteSession(record.id);

      await store.touchSession(record.id, new Date());

      expect(await store.getSession(record.id)).toBeUndefined();
    });
  });

  it('deleteSession answers whether this call deleted the session', async () => {
    const record = session(await createUser());
    await store.createSession(record);

    expect(await store.deleteSession(record.id)).toBe(true);
    expect(await store.deleteSession(record.id)).toBe(false);
    expect(await store.getSession(record.id)).toBeUndefined();
    // Published once, by the call that deleted it: the WebSocket gateway
    // closes the sockets of that session.
    expect(ended).toEqual([{ sessionId: record.id }]);
  });

  it("lists and deletes only the given user's sessions", async () => {
    const userId = await createUser();
    const otherUserId = await createUser();
    const first = session(userId);
    const second = session(userId);
    const other = session(otherUserId);
    for (const record of [first, second, other]) {
      await store.createSession(record);
    }

    const listed = await store.listUserSessions(userId);
    expect(listed.map((s) => s.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );

    await store.deleteUserSessions(userId);

    expect(await store.listUserSessions(userId)).toEqual([]);
    expect(await store.getSession(other.id)).toBeDefined();
    expect(ended).toEqual([{ userId }]);
  });

  it('deletes the sessions of a deleted user', async () => {
    const userId = await createUser();
    const record = session(userId);
    await store.createSession(record);

    await db.delete(users).where(eq(users.id, userId));

    expect(await store.getSession(record.id)).toBeUndefined();
  });
});
