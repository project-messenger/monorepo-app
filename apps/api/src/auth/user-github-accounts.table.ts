import {
  bigint,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';

/**
 * GitHub accounts linked to users (KAN-56). One row per linked GitHub account;
 * a user has at most one GitHub account and a GitHub account belongs to one
 * user. The user access token is not stored: it is only needed while signing
 * in here, and the integration task decides whether it stores tokens at all.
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
  ],
);
