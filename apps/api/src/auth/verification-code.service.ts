import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { MailService } from '../mail/mail.service.js';
import { verificationCodeEmail } from '../mail/verification-code-email.js';
import { users } from '../users/users.table.js';
import { emailVerificationCodes as codes } from './email-verification-codes.table.js';
import {
  CODE_MAX_ATTEMPTS,
  CODE_RESEND_COOLDOWN_SECONDS,
  CODE_TTL_SECONDS,
  type CodeCheck,
  checkAttempt,
  generateCode,
  hashCode,
} from './verification-code.js';

/**
 * Email codes of unverified accounts (ADR-0017). Every limit is checked by the
 * database in the same statement that changes the row, so two requests at
 * once can't send two emails or get a fourth attempt.
 *
 * Times come from the database (`now()`), not from Node: with several backend
 * instances there is one clock.
 */
@Injectable()
export class VerificationCodeService {
  private readonly logger = new Logger(VerificationCodeService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly mail: MailService,
  ) {}

  /**
   * Replaces the user's code with a new one and emails it, unless the last
   * one went out less than 60 s ago — then does nothing. Never throws on a
   * failed email (ADR-0015): the caller answers as usual, and the person asks
   * for a code again.
   */
  async send(user: { id: string; email: string }): Promise<void> {
    const code = generateCode();
    const fresh = {
      codeHash: hashCode(code),
      expiresAt: sql`now() + make_interval(secs => ${CODE_TTL_SECONDS})`,
      attempts: 0,
      sentAt: sql`now()`,
    };

    // No code yet → INSERT. A code exists → the UPDATE runs only when
    // `setWhere` holds; otherwise Postgres skips it and RETURNING is empty.
    const [issued] = await this.db
      .insert(codes)
      .values({ userId: user.id, ...fresh })
      .onConflictDoUpdate({
        target: codes.userId,
        set: fresh,
        setWhere: sql`${codes.sentAt} <= now() - make_interval(secs => ${CODE_RESEND_COOLDOWN_SECONDS})`,
      })
      .returning({ userId: codes.userId });
    if (!issued) return;

    try {
      await this.mail.send(
        verificationCodeEmail({
          to: user.email,
          code,
          ttlMinutes: CODE_TTL_SECONDS / 60,
        }),
      );
    } catch (error) {
      // The user id, not the code or the address: logs must not hold either.
      this.logger.error(
        `Could not send the verification code to user ${user.id}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Spends one attempt on `code`. When it is right, marks the email verified
   * and deletes the code; the caller then signs the user in.
   */
  async verify(userId: string, code: string): Promise<CodeCheck> {
    // Counting the attempt and reading the hash is one statement: the WHERE
    // lets at most three requests through, however many run at once.
    const [attempt] = await this.db
      .update(codes)
      .set({ attempts: sql`${codes.attempts} + 1` })
      .where(
        and(
          eq(codes.userId, userId),
          lt(codes.attempts, CODE_MAX_ATTEMPTS),
          gt(codes.expiresAt, sql`now()`),
        ),
      )
      .returning({ codeHash: codes.codeHash, attempts: codes.attempts });

    const result = checkAttempt(code, attempt);
    if (result !== 'verified') return result;

    // Both or neither: a verified account must not keep a live code.
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ emailVerifiedAt: sql`now()` })
        .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
      await tx.delete(codes).where(eq(codes.userId, userId));
    });
    return 'verified';
  }
}
