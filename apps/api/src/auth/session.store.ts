import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type SessionRecord,
  type SessionStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, lt } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { SessionEndings } from './session-endings.js';
import { sessions } from './sessions.table.js';

/**
 * Keeps @nestjs/authentication sessions in PostgreSQL (ADR-0013). Without a
 * registered store the package falls back to an in-memory one, which loses
 * every session on restart and isn't shared between backend instances, and in
 * production it refuses to start.
 *
 * Each method follows the rule written on `SessionStore` in the package
 * types; test/session-store.e2e-spec.ts checks them against a real database.
 *
 * Deleting sessions is also published to SessionEndings: every way a session
 * ends (sign-out, a sign-in replacing it, sign-out everywhere) goes through
 * `deleteSession()` or `deleteUserSessions()`.
 */
@Injectable()
export class DrizzleSessionStore implements SessionStore {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    storage: AuthenticationStorage,
    private readonly endings: SessionEndings,
  ) {
    storage.registerSource({ sessions: this });
  }

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, id))
      .limit(1);
    return row && toRecord(row);
  }

  async createSession(record: SessionRecord): Promise<void> {
    // Keeps the table bounded: nobody else deletes sessions that simply
    // expired. "Now" is the session's creation time, from SessionService's
    // clock: the store never uses the database clock (`now()`).
    await this.db
      .delete(sessions)
      .where(lt(sessions.expiresAt, record.createdAt));
    // Columns are listed one by one: `record` must not leak anything else
    // into the row, and `undefined` becomes NULL.
    await this.db.insert(sessions).values({
      id: record.id,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastActiveAt: record.lastActiveAt,
      mfa: record.mfa ?? null,
      metadata: record.metadata ?? null,
    });
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    // One conditional UPDATE, not read-then-write: a session that a sign-out
    // deleted meanwhile has no row to update, so it can't come back. The
    // `<` keeps time moving forward when two requests touch at once.
    await this.db
      .update(sessions)
      .set({ lastActiveAt })
      .where(and(eq(sessions.id, id), lt(sessions.lastActiveAt, lastActiveAt)));
  }

  async deleteSession(id: string): Promise<boolean> {
    // The answer comes from the same statement: of two concurrent deletes
    // (sign-out and rotation), exactly one gets `true`.
    const deleted = await this.db
      .delete(sessions)
      .where(eq(sessions.id, id))
      .returning({ id: sessions.id });
    if (deleted.length === 0) {
      return false;
    }
    this.endings.publish({ sessionId: id });
    return true;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const rows = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, userId));
    return rows.map(toRecord);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
    this.endings.publish({ userId });
  }
}

/**
 * A row as the package expects it: optional fields are absent, never `null`
 * (the database stores "no value" as NULL).
 */
function toRecord(row: typeof sessions.$inferSelect): SessionRecord {
  const { mfa, metadata, ...required } = row;
  const record: SessionRecord = required;
  if (mfa !== null) record.mfa = mfa;
  if (metadata !== null) record.metadata = metadata;
  return record;
}
