import { pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Stored normalized (trim → NFC → lower case, see `email` in
    // src/auth/auth.schema.ts), so a plain unique constraint is enough: no
    // `lower(email)` index, and every query compares the stored value as is.
    email: text('email').notNull(),
    name: text('name').notNull(),
    // NULL for accounts that sign in only with GitHub (KAN-56). The value is a
    // self-describing scrypt hash from PasswordHasher, never the password.
    passwordHash: text('password_hash'),
    // NULL until the email code is entered (ADR-0017): such an account gets no
    // session. A time, not a boolean: it also tells when.
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  // The name is what isUniqueViolation() checks to answer 409 `email_taken`.
  (t) => [unique('users_email_unique').on(t.email)],
);
