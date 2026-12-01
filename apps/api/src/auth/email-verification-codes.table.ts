import {
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';

/**
 * The email code of an account that is not verified yet (ADR-0017). At most
 * one per user: a new code replaces the old one, a verified account has none.
 */
export const emailVerificationCodes = pgTable(
  'email_verification_codes',
  {
    // The primary key is what keeps one code per user and what
    // `ON CONFLICT (user_id)` replaces.
    userId: uuid('user_id').primaryKey(),
    // SHA-256 of the 6 digits (hex), never the code itself.
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    // Wrong entries so far; the code burns at 3.
    attempts: integer('attempts').notNull().default(0),
    // When the code was sent: a new one is not sent until 60 s later.
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      name: 'email_verification_codes_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
  ],
);
