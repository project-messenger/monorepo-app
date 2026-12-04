import {
  foreignKey,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';

/**
 * What a token proves: `EmailTokenPurpose` of @nestjs/authentication. Only
 * password reset (KAN-89) uses the table now. Email verification is our own
 * code (ADR-0017), but the package type has both values.
 */
export const emailTokenPurpose = pgEnum('email_token_purpose', [
  'password-reset',
  'email-verification',
]);

/**
 * Links sent by email, stored for @nestjs/authentication (`EmailTokenStore`,
 * see DrizzleEmailTokenStore). The token itself is only in the email; the row
 * holds its SHA-256.
 */
export const emailTokens = pgTable(
  'email_tokens',
  {
    // SHA-256 of the token (base64url), computed by the package.
    id: text('id').primaryKey(),
    purpose: emailTokenPurpose('purpose').notNull(),
    userId: uuid('user_id').notNull(),
    // The address the link went to: it works only while the account keeps it.
    email: text('email').notNull(),
    // Password reset: SHA-256 of the password hash at sending time, so any
    // password change makes the link stop working.
    fingerprint: text('fingerprint'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      name: 'email_tokens_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // deleteUserEmailTokens() and the 60 s check find tokens by user.
    index('email_tokens_user_id_purpose_idx').on(t.userId, t.purpose),
  ],
);
