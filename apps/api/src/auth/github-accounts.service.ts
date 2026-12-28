import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, or, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import { isUniqueViolation } from '../database/constraint-violation.js';
import { users } from '../users/users.table.js';
import { emailVerificationCodes } from './email-verification-codes.table.js';
import type { GithubIdentity } from './github-oauth.js';
import type { GithubStoredTokenColumns } from './github-token-cipher.js';
import { userGithubAccounts } from './user-github-accounts.table.js';

export type GithubAccountLinkErrorReason =
  'account_linked_elsewhere' | 'another_account_linked' | 'link_failed';

/** The GitHub account cannot be attached to this user. */
export class GithubAccountLinkError extends Error {
  constructor(
    message: string,
    readonly reason: GithubAccountLinkErrorReason = 'link_failed',
  ) {
    super(message);
    this.name = 'GithubAccountLinkError';
  }
}

/** Internal signal for rolling back a transaction that lost a concurrent link race. */
class GithubLinkRaceRollback extends Error {}

/**
 * Links a verified GitHub identity to a user (KAN-56):
 * 1. already linked by `github_id` → that user signs in;
 * 2. email matches an account → link to it. An unverified account is claimed
 *    the same way registration by an invitation link claims one (ADR-0017):
 *    the GitHub verified email proves the mailbox, so the old password hash
 *    and name cannot stay with whoever registered the address first;
 * 3. otherwise a new verified user without a password (`password_hash = NULL`).
 */
@Injectable()
export class GithubAccountsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async findOrCreateLinked(
    identity: GithubIdentity,
    tokenColumns?: GithubStoredTokenColumns,
  ): Promise<{ id: string }> {
    const linked = await this.findByGithubId(this.db, identity.githubId);
    if (linked) {
      if (!tokenColumns) return linked;
      // The row might have been unlinked or replaced between the read and
      // the update: only update the exact pair we saw, otherwise fall through
      // to the transaction and resolve the new state there.
      const [updated] = await this.db
        .update(userGithubAccounts)
        .set({ login: identity.login, ...tokenColumns })
        .where(
          and(
            eq(userGithubAccounts.userId, linked.id),
            eq(userGithubAccounts.githubId, identity.githubId),
          ),
        )
        .returning({ userId: userGithubAccounts.userId });
      if (updated) return linked;
    }

    try {
      return await this.db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({
            email: identity.email,
            name: identity.name,
            passwordHash: null,
            emailVerifiedAt: sql`now()`,
          })
          .onConflictDoUpdate({
            target: users.email,
            set: {
              // Only an unverified account may be taken over; a verified one
              // keeps its name and password and just gets the GitHub link.
              name: sql`CASE WHEN ${users.emailVerifiedAt} IS NULL THEN excluded.name ELSE ${users.name} END`,
              passwordHash: sql`CASE WHEN ${users.emailVerifiedAt} IS NULL THEN NULL ELSE ${users.passwordHash} END`,
              emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, excluded.email_verified_at)`,
            },
          })
          .returning({ id: users.id });
        if (!user) {
          throw new GithubAccountLinkError(
            'GitHub account could not be linked',
          );
        }

        // A verified account cannot keep a live email code (ADR-0017).
        await tx
          .delete(emailVerificationCodes)
          .where(eq(emailVerificationCodes.userId, user.id));

        const [link] = await tx
          .insert(userGithubAccounts)
          .values({
            userId: user.id,
            githubId: identity.githubId,
            login: identity.login,
            ...tokenColumns,
          })
          .onConflictDoNothing()
          .returning({ userId: userGithubAccounts.userId });
        if (link) return { id: link.userId };

        // A concurrent callback for the same GitHub account won the insert:
        // sign in as its user. A conflict on user_id means this user already
        // has another GitHub account, which is refused.
        const existing = await this.findByGithubId(tx, identity.githubId);
        if (existing) {
          if (existing.id === user.id) return existing;
          // The transaction also updated or created `user` and deleted its
          // codes; roll all of that back before returning the winner.
          throw new GithubLinkRaceRollback();
        }
        throw new GithubAccountLinkError(
          'This user already has another GitHub account linked',
          'another_account_linked',
        );
      });
    } catch (error) {
      if (!(error instanceof GithubLinkRaceRollback)) throw error;
      const winner = await this.findByGithubId(this.db, identity.githubId);
      if (winner) return winner;
      throw new GithubAccountLinkError('GitHub account could not be linked');
    }
  }

  /**
   * Links a GitHub account to an already signed-in user (KAN-139) and stores
   * its encrypted tokens. The user keeps their session; a different GitHub
   * account cannot replace the linked one, and a GitHub account linked to
   * another user is refused.
   */
  async linkToUser(
    userId: string,
    identity: Pick<GithubIdentity, 'githubId' | 'login'>,
    tokenColumns: GithubStoredTokenColumns,
  ): Promise<void> {
    try {
      const [byUser] = await this.db
        .select({ githubId: userGithubAccounts.githubId })
        .from(userGithubAccounts)
        .where(eq(userGithubAccounts.userId, userId))
        .limit(1);
      if (byUser) {
        if (byUser.githubId !== identity.githubId) {
          throw new GithubAccountLinkError(
            'This user already has another GitHub account linked',
            'another_account_linked',
          );
        }
        await this.updateLinkedAccount(userId, identity, tokenColumns);
        return;
      }
      const [byGithub] = await this.db
        .select({ userId: userGithubAccounts.userId })
        .from(userGithubAccounts)
        .where(eq(userGithubAccounts.githubId, identity.githubId))
        .limit(1);
      if (byGithub) {
        if (byGithub.userId === userId) {
          // A concurrent callback for the same user and GitHub account won
          // the insert between our two reads.
          await this.updateLinkedAccount(userId, identity, tokenColumns);
          return;
        }
        throw new GithubAccountLinkError(
          'This GitHub account is already linked to another user',
          'account_linked_elsewhere',
        );
      }
      await this.db.insert(userGithubAccounts).values({
        userId,
        githubId: identity.githubId,
        login: identity.login,
        ...tokenColumns,
      });
    } catch (error) {
      if (error instanceof GithubAccountLinkError) throw error;
      if (
        isUniqueViolation(error, 'user_github_accounts_user_id_unique') ||
        isUniqueViolation(error, 'user_github_accounts_github_id_unique')
      ) {
        await this.resolveLinkConflict(userId, identity, tokenColumns);
        return;
      }
      throw error;
    }
  }

  private async updateLinkedAccount(
    userId: string,
    identity: Pick<GithubIdentity, 'githubId' | 'login'>,
    tokenColumns: GithubStoredTokenColumns,
  ): Promise<void> {
    const [updated] = await this.db
      .update(userGithubAccounts)
      .set({ login: identity.login, ...tokenColumns })
      .where(
        and(
          eq(userGithubAccounts.userId, userId),
          eq(userGithubAccounts.githubId, identity.githubId),
        ),
      )
      .returning({ userId: userGithubAccounts.userId });
    if (!updated) {
      throw new GithubAccountLinkError(
        'The GitHub account link changed while it was being updated',
      );
    }
  }

  /**
   * A unique violation on INSERT may come from two concurrent callbacks for
   * the same user and GitHub account, not from a real conflict: check the
   * stored rows before choosing the reason.
   */
  private async resolveLinkConflict(
    userId: string,
    identity: Pick<GithubIdentity, 'githubId' | 'login'>,
    tokenColumns: GithubStoredTokenColumns,
  ): Promise<void> {
    const rows = await this.db
      .select({
        userId: userGithubAccounts.userId,
        githubId: userGithubAccounts.githubId,
      })
      .from(userGithubAccounts)
      .where(
        or(
          eq(userGithubAccounts.userId, userId),
          eq(userGithubAccounts.githubId, identity.githubId),
        ),
      );
    const byUser = rows.find((row) => row.userId === userId);
    if (byUser) {
      if (byUser.githubId !== identity.githubId) {
        throw new GithubAccountLinkError(
          'This user already has another GitHub account linked',
          'another_account_linked',
        );
      }
      await this.updateLinkedAccount(userId, identity, tokenColumns);
      return;
    }
    if (rows.some((row) => row.githubId === identity.githubId)) {
      throw new GithubAccountLinkError(
        'This GitHub account is already linked to another user',
        'account_linked_elsewhere',
      );
    }
    throw new GithubAccountLinkError('GitHub account could not be linked');
  }

  /**
   * Removes the user's GitHub link with its stored tokens (KAN-156). The
   * GitHub account becomes free to link to another user; repeating the call
   * when there is no link does nothing.
   */
  async unlinkFromUser(userId: string): Promise<void> {
    await this.db
      .delete(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, userId));
  }

  private async findByGithubId(
    db: Database | Transaction,
    githubId: string,
  ): Promise<{ id: string } | undefined> {
    const [row] = await db
      .select({ id: userGithubAccounts.userId })
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.githubId, githubId))
      .limit(1);
    return row;
  }
}
