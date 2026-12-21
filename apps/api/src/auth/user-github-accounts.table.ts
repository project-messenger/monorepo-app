import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';

/**
 * GitHub accounts linked to users (KAN-56, KAN-133). One row per linked
 * GitHub account; a user has at most one GitHub account and a GitHub account
 * belongs to one user. The user access and refresh tokens are stored encrypted
 * (ADR-0027); the database only sees ciphertext and the expiry times.
 */
export const userGithubAccounts = pgTable(
  'user_github_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    // GitHub's numeric user id, bigint in the database and a decimal string
    // here: it may outgrow JavaScript's safe integer range.
    githubId: bigint('github_id', { mode: 'string' }).notNull(),
    // The GitHub login at the time the account was linked, for display and
    // support; the stable identity is githubId.
    login: text('login').notNull(),
    // AES-256-GCM ciphertext (version, nonce, tag and bytes) and expiries of
    // the OAuth user tokens (KAN-133, ADR-0027). All five fields are null
    // until GitHub authorization is stored, and all are cleared together when
    // refresh fails or the user revokes the app.
    accessTokenEncrypted: text('access_token_encrypted'),
    refreshTokenEncrypted: text('refresh_token_encrypted'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', {
      withTimezone: true,
    }),
    tokenUpdatedAt: timestamp('token_updated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // A GitHub account belongs to one user, and deleting the user unlinks it.
    foreignKey({
      name: 'user_github_accounts_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    unique('user_github_accounts_user_id_unique').on(t.userId),
    unique('user_github_accounts_github_id_unique').on(t.githubId),
    check(
      'user_github_accounts_tokens_all_or_none',
      sql`(${t.accessTokenEncrypted} IS NULL
          AND ${t.refreshTokenEncrypted} IS NULL
          AND ${t.accessTokenExpiresAt} IS NULL
          AND ${t.refreshTokenExpiresAt} IS NULL
          AND ${t.tokenUpdatedAt} IS NULL)
        OR (${t.accessTokenEncrypted} IS NOT NULL
          AND ${t.refreshTokenEncrypted} IS NOT NULL
          AND ${t.accessTokenExpiresAt} IS NOT NULL
          AND ${t.refreshTokenExpiresAt} IS NOT NULL
          AND ${t.tokenUpdatedAt} IS NOT NULL)`,
    ),
  ],
);
