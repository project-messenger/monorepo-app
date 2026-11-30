import type { MfaState } from '@nestjs/authentication';
import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';

/**
 * Sessions of @nestjs/authentication, one row per signed-in browser. Columns
 * follow `SessionRecord` from the package; DrizzleSessionStore maps between
 * them. Times have no defaults: they come from SessionService's clock, never
 * the database's.
 */
export const sessions = pgTable(
  'sessions',
  {
    // SHA-256 of the cookie token (hex). The token itself is never stored, so
    // a leaked table can't be used to sign in.
    id: text('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    // Absolute expiry: activity never extends a session past it.
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    // For the idle timeout, moved forward by `touchSession()`.
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull(),
    // We don't use two-factor yet, but the store must keep every field of
    // `SessionRecord`: the package may write them.
    mfa: text('mfa').$type<MfaState>(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  },
  (t) => [
    // A session can't outlive its user: deleting a user deletes its sessions.
    foreignKey({
      name: 'sessions_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // PostgreSQL doesn't index foreign keys by itself; `listUserSessions()`
    // and `deleteUserSessions()` look sessions up by user.
    index('sessions_user_id_idx').on(t.userId),
  ],
);
