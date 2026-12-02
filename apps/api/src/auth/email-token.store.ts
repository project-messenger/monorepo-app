import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type EmailTokenPurpose,
  type EmailTokenRecord,
  type EmailTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, lte } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { emailTokens } from './email-tokens.table.js';

/**
 * Keeps the links that @nestjs/authentication sends by email (password
 * reset, KAN-89) in PostgreSQL. Without a registered store the package keeps
 * them in memory: lost on restart, not shared between backend instances, and
 * refused in production.
 *
 * The package asks the store to stay bounded, because anyone can ask for a
 * link: expired rows are deleted as new ones are saved. There is no extra
 * cap. A token is only saved for an existing account, and
 * PasswordResetAccountHandler keeps at most one live link per user (it deletes the
 * older ones), so the table holds at most about one row per user.
 *
 * Each method follows the rule written on `EmailTokenStore` in the package
 * types. test/email-token-store.e2e-spec.ts checks them against a real
 * database.
 */
@Injectable()
export class DrizzleEmailTokenStore implements EmailTokenStore {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ emailTokens: this });
  }

  async saveEmailToken(record: EmailTokenRecord): Promise<void> {
    // "Now" is the token's creation time from the package's clock, as in
    // DrizzleSessionStore: `expiresAt` comes from the same clock.
    await this.db
      .delete(emailTokens)
      .where(lte(emailTokens.expiresAt, record.createdAt));
    // Column by column: nothing else from `record` reaches the row.
    await this.db.insert(emailTokens).values({
      id: record.id,
      purpose: record.purpose,
      userId: record.userId,
      email: record.email,
      fingerprint: record.fingerprint ?? null,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    });
  }

  async consumeEmailToken(
    id: string,
    purpose: EmailTokenPurpose,
  ): Promise<EmailTokenRecord | undefined> {
    // One statement: of two requests with the same link, only one gets the
    // row back, so a link works once.
    const [row] = await this.db
      .delete(emailTokens)
      .where(and(eq(emailTokens.id, id), eq(emailTokens.purpose, purpose)))
      .returning();
    return row && toRecord(row);
  }

  async deleteUserEmailTokens(
    userId: string,
    purpose: EmailTokenPurpose,
  ): Promise<void> {
    await this.db
      .delete(emailTokens)
      .where(
        and(eq(emailTokens.userId, userId), eq(emailTokens.purpose, purpose)),
      );
  }
}

/** Optional fields are absent, never `null`, as the package expects. */
function toRecord(row: typeof emailTokens.$inferSelect): EmailTokenRecord {
  const { fingerprint, ...required } = row;
  const record: EmailTokenRecord = required;
  if (fingerprint !== null) record.fingerprint = fingerprint;
  return record;
}
