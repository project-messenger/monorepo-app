import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  AuthenticationRegistry,
  PasswordResetHandler,
  type PasswordResetAccount,
  type PasswordResetLink,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, lte, ne, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { describeMailError } from '../mail/mail-error.js';
import { MailService } from '../mail/mail.service.js';
import { passwordResetEmail } from '../mail/password-reset-email.js';
import { users } from '../users/users.table.js';
import { emailTokens } from './email-tokens.table.js';
import { emailVerificationCodes } from './email-verification-codes.table.js';

/** How long a reset link works (AuthModule passes it to the package). */
export const PASSWORD_RESET_TTL_MINUTES = 60;
/** At most one reset email per account in this time. */
export const PASSWORD_RESET_COOLDOWN_SECONDS = 60;

/**
 * Our side of the package's password reset (KAN-89). `PasswordResetService`
 * (@nestjs/authentication) makes the token, stores its hash through
 * DrizzleEmailTokenStore, checks the link when it comes back and ends every
 * session. This class finds the account, sends the email and stores the new
 * password.
 */
@Injectable()
export class PasswordResetAccountHandler extends PasswordResetHandler {
  private readonly logger = new Logger(PasswordResetAccountHandler.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly mail: MailService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('passwordReset', this);
  }

  /**
   * The package calls it with the address already normalized, the same rule
   * as `users.email` (src/auth/auth.schema.ts), so a plain `=` finds it.
   */
  async findUser(email: string): Promise<PasswordResetAccount | null> {
    const [user] = await this.db
      .select({
        id: users.id,
        email: users.email,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(eq(users.email, email));
    return user ?? null;
  }

  /**
   * Emails the link, unless the account got one less than 60 s ago: then this
   * link is deleted and nothing is sent, and the earlier link keeps working.
   * Once the email is sent, the account's older links are deleted: only the
   * newest one works. If sending fails, they stay, so the person can still
   * use an earlier email.
   *
   * Never throws (ADR-0015): the package runs this after the request has
   * answered and would log the error with its stack, and a database error's
   * text can contain the email address.
   */
  async send(link: PasswordResetLink): Promise<void> {
    const id = tokenId(link.url);
    let createdAt: Date | null;
    try {
      createdAt = await this.claimCooldown(link.userId, id);
    } catch (error) {
      this.logger.error(
        `Could not check the password reset limit for user ${link.userId}: ${describeDatabaseError(error)}`,
      );
      return;
    }
    if (!createdAt) return;

    try {
      await this.mail.send(
        passwordResetEmail({
          to: link.email,
          link: link.url,
          ttlMinutes: PASSWORD_RESET_TTL_MINUTES,
        }),
      );
    } catch (error) {
      // The user id only: the link and the address must not reach the logs.
      this.logger.error(
        `Could not send the password reset link to user ${link.userId}: ${describeMailError(error)}`,
      );
      return;
    }

    try {
      // Older than this link only: a link saved after it (a request more
      // than 60 s later) is newer and must keep working.
      await this.db
        .delete(emailTokens)
        .where(
          and(
            eq(emailTokens.userId, link.userId),
            eq(emailTokens.purpose, 'password-reset'),
            ne(emailTokens.id, id),
            lte(emailTokens.createdAt, createdAt),
          ),
        );
    } catch (error) {
      this.logger.error(
        `Could not delete older password reset links of user ${link.userId}: ${describeDatabaseError(error)}`,
      );
    }
  }

  /**
   * When this link may be emailed, its `createdAt`; `null` when it may not:
   * it is gone already, or another link of the account is less than 60 s
   * apart from it (then this one is deleted).
   */
  private claimCooldown(userId: string, id: string): Promise<Date | null> {
    return this.db.transaction(async (tx) => {
      // Two requests at once both saved a token before getting here. The
      // lock on the user row makes them take turns, so the second one sees
      // the first one's token and stays silent.
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for('no key update');
      const [mine] = await tx
        .select({ createdAt: emailTokens.createdAt })
        .from(emailTokens)
        .where(eq(emailTokens.id, id));
      // Already used or deleted by another request: nothing to send.
      if (!mine) return null;
      const others = await tx
        .select({ createdAt: emailTokens.createdAt })
        .from(emailTokens)
        .where(
          and(
            eq(emailTokens.userId, userId),
            eq(emailTokens.purpose, 'password-reset'),
            ne(emailTokens.id, id),
          ),
        );
      const cooldownStart =
        mine.createdAt.getTime() - PASSWORD_RESET_COOLDOWN_SECONDS * 1000;
      if (others.some((token) => token.createdAt.getTime() > cooldownStart)) {
        await tx.delete(emailTokens).where(eq(emailTokens.id, id));
        return null;
      }
      return mine.createdAt;
    });
  }

  /**
   * The new password, and the email counts as verified: the link proved the
   * person reads it (ADR-0017, clarified in KAN-89). An unverified account's
   * sign-up code is no longer needed, so it goes too.
   */
  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          passwordHash,
          emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())`,
        })
        .where(eq(users.id, userId));
      await tx
        .delete(emailVerificationCodes)
        .where(eq(emailVerificationCodes.userId, userId));
    });
  }
}

/**
 * The row id of the link's token: the package stores a token as its SHA-256
 * in base64url (`EmailTokenRecord.id`), and `send()` only gets the link. If a
 * package update changes that, no reset email is sent at all, and
 * test/password-reset.e2e-spec.ts fails.
 */
function tokenId(url: string): string {
  const token = new URL(url).searchParams.get('token') ?? '';
  return createHash('sha256').update(token).digest('base64url');
}

/**
 * What of a failed query may go to a log: the error class and PostgreSQL's
 * code (e.g. 40P01), never `message`, which quotes the query's parameters,
 * the email address among them.
 */
function describeDatabaseError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const cause: unknown = error.cause;
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause
      ? cause.code
      : undefined;
  return typeof code === 'string' ? `${error.name} code=${code}` : error.name;
}
