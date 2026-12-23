import { Inject, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import { GithubOAuthClient, GithubOAuthError } from './github.client.js';
import {
  GithubTokenCipher,
  GithubTokenCipherError,
} from './github-token-cipher.js';
import { userGithubAccounts } from './user-github-accounts.table.js';

const TOKEN_ROW = {
  accessTokenEncrypted: userGithubAccounts.accessTokenEncrypted,
  refreshTokenEncrypted: userGithubAccounts.refreshTokenEncrypted,
  accessTokenExpiresAt: userGithubAccounts.accessTokenExpiresAt,
  refreshTokenExpiresAt: userGithubAccounts.refreshTokenExpiresAt,
};

/** Refresh a little before GitHub rejects the access token. */
const REFRESH_SKEW_MS = 60_000;

const CLEARED_TOKENS = {
  accessTokenEncrypted: null,
  refreshTokenEncrypted: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
  tokenUpdatedAt: null,
} as const;

function isUnauthorized(error: unknown): boolean {
  return error instanceof GithubOAuthError && error.status === 401;
}

function isInvalidRefresh(error: unknown): boolean {
  return (
    error instanceof GithubOAuthError &&
    (error.oauthError === 'bad_refresh_token' ||
      error.oauthError === 'invalid_grant')
  );
}

/**
 * Access to the encrypted GitHub user tokens (KAN-139, ADR-0027):
 * - `withValidToken` decrypts the access token, refreshes it ahead of expiry
 *   or after a 401, and retries the GitHub call once;
 * - refresh runs under a row lock so two API instances never use one rotating
 *   refresh token at the same time;
 * - an invalid/expired refresh token clears the stored tokens (the user must
 *   connect GitHub again); a network or GitHub outage keeps them;
 * - no method returns or logs a token, ciphertext or refresh value.
 */
@Injectable()
export class GithubUserTokensService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    @Inject(GithubOAuthClient)
    private readonly github: Pick<GithubOAuthClient, 'refreshUserToken'>,
    @Inject(GithubTokenCipher)
    private readonly cipher: Pick<
      GithubTokenCipher,
      'isConfigured' | 'encrypt' | 'decrypt' | 'encryptTokenSet'
    >,
  ) {}

  /**
   * Runs `action` with a valid GitHub user access token. Returns `null` when
   * the user has no usable GitHub authorization (not linked, revoked, expired
   * or stored tokens cannot be decrypted): callers answer
   * `403 github_authorization_required`. Other GitHub errors are rethrown.
   */
  async withValidToken<T>(
    userId: string,
    action: (token: string) => Promise<T>,
  ): Promise<T | null> {
    if (!this.cipher.isConfigured()) return null;
    const accessToken = await this.obtainAccessToken(userId, null);
    if (accessToken === null) return null;
    try {
      return await action(accessToken);
    } catch (error) {
      if (!isUnauthorized(error)) throw error;
      // Tell the locked refresh which token got the 401: another tab or API
      // instance may already have stored a fresh pair meanwhile.
      const refreshed = await this.obtainAccessToken(userId, accessToken);
      if (refreshed === null) return null;
      try {
        return await action(refreshed);
      } catch (retryError) {
        if (!isUnauthorized(retryError)) throw retryError;
        await this.clearTokensIfCurrent(userId, refreshed);
        return null;
      }
    }
  }

  /** Clears stored tokens, e.g. on an invalid refresh token or app revocation. */
  async clearTokens(userId: string): Promise<void> {
    await this.db
      .update(userGithubAccounts)
      .set(CLEARED_TOKENS)
      .where(eq(userGithubAccounts.userId, userId));
  }

  private async obtainAccessToken(
    userId: string,
    failedToken: string | null,
  ): Promise<string | null> {
    const [row] = await this.db
      .select(TOKEN_ROW)
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, userId))
      .limit(1);
    if (
      !row ||
      row.accessTokenEncrypted === null ||
      row.refreshTokenEncrypted === null ||
      row.accessTokenExpiresAt === null ||
      row.refreshTokenExpiresAt === null
    ) {
      return null;
    }
    if (
      failedToken === null &&
      row.accessTokenExpiresAt.getTime() > Date.now() + REFRESH_SKEW_MS
    ) {
      return this.decryptAccessToken(row.accessTokenEncrypted);
    }
    return this.refreshLocked(userId, failedToken);
  }

  private async refreshLocked(
    userId: string,
    failedToken: string | null,
  ): Promise<string | null> {
    return this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select(TOKEN_ROW)
        .from(userGithubAccounts)
        .where(eq(userGithubAccounts.userId, userId))
        .limit(1)
        .for('update');
      if (
        !locked ||
        locked.accessTokenEncrypted === null ||
        locked.refreshTokenEncrypted === null ||
        locked.accessTokenExpiresAt === null ||
        locked.refreshTokenExpiresAt === null
      ) {
        return null;
      }
      if (failedToken !== null) {
        // Someone may have refreshed the pair while this request waited for
        // the row lock. Reuse that newer token instead of refreshing again.
        const current = this.decryptAccessToken(locked.accessTokenEncrypted);
        if (current === null) return null;
        if (current !== failedToken) return current;
      } else if (
        locked.accessTokenExpiresAt.getTime() >
        Date.now() + REFRESH_SKEW_MS
      ) {
        return this.decryptAccessToken(locked.accessTokenEncrypted);
      }
      if (locked.refreshTokenExpiresAt.getTime() <= Date.now()) {
        await clearTokensIn(tx, userId);
        return null;
      }
      let refreshToken: string;
      try {
        refreshToken = this.cipher.decrypt(locked.refreshTokenEncrypted);
      } catch (error) {
        if (error instanceof GithubTokenCipherError) return null;
        throw error;
      }
      let tokens;
      try {
        tokens = await this.github.refreshUserToken(refreshToken);
      } catch (error) {
        if (isInvalidRefresh(error)) {
          await clearTokensIn(tx, userId);
          return null;
        }
        throw error;
      }
      const encrypted = this.cipher.encryptTokenSet(tokens);
      if (encrypted === null) {
        throw new GithubOAuthError(
          'GitHub token refresh returned incomplete tokens',
        );
      }
      await tx
        .update(userGithubAccounts)
        .set(encrypted)
        .where(eq(userGithubAccounts.userId, userId));
      return tokens.accessToken;
    });
  }

  private async clearTokensIfCurrent(
    userId: string,
    failedToken: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          accessTokenEncrypted: userGithubAccounts.accessTokenEncrypted,
        })
        .from(userGithubAccounts)
        .where(eq(userGithubAccounts.userId, userId))
        .limit(1)
        .for('update');
      if (!row?.accessTokenEncrypted) return;
      let current: string | null;
      try {
        current = this.cipher.decrypt(row.accessTokenEncrypted);
      } catch (error) {
        if (error instanceof GithubTokenCipherError) return;
        throw error;
      }
      // A concurrent sign-in or another request may have stored a fresh pair
      // while this action was in flight; never wipe that newer token.
      if (current === failedToken) await clearTokensIn(tx, userId);
    });
  }

  private decryptAccessToken(encrypted: string): string | null {
    try {
      return this.cipher.decrypt(encrypted);
    } catch (error) {
      if (error instanceof GithubTokenCipherError) return null;
      throw error;
    }
  }
}

async function clearTokensIn(tx: Transaction, userId: string): Promise<void> {
  await tx
    .update(userGithubAccounts)
    .set(CLEARED_TOKENS)
    .where(eq(userGithubAccounts.userId, userId));
}
