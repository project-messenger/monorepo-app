import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Env } from '../config/env.schema.js';
import { describeDatabaseError } from '../database/database-error.js';
import {
  GithubAccountLinkError,
  GithubAccountsService,
} from '../auth/github-accounts.service.js';
import { GithubOAuthStateStore } from '../auth/github-oauth-state.store.js';
import {
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  createOAuthState,
  githubLinkCallbackUrl,
  githubLinkOAuthStateCookie,
  parseOAuthState,
  safeReturnTo,
  stateMatches,
  type GithubOAuthStateCookie,
} from '../auth/github-oauth.js';
import { GithubOAuthClient, GithubOAuthError } from '../auth/github.client.js';
import {
  GithubTokenCipher,
  GithubTokenCipherError,
} from '../auth/github-token-cipher.js';
import { GithubIntegrationConfig } from './github-integration.config.js';

export type GithubLinkStartResult =
  | {
      ok: true;
      state: string;
      returnTo: string;
      authorizeUrl: string;
    }
  | { ok: false; redirectTo: string };

export interface GithubLinkCallbackInput {
  userId: string;
  code?: string;
  state?: string;
  error?: string;
  stateCookie?: string;
  callbackUrl: string;
}

type LinkResult =
  | 'connected'
  | 'access_denied'
  | 'oauth_failed'
  | 'account_linked_elsewhere'
  | 'another_account_linked';

/**
 * Connects a GitHub account to an already signed-in user (KAN-139,
 * ADR-0027): starts the OAuth web flow with `offline_access`, verifies the
 * one-time state bound to that user, stores the encrypted access and refresh
 * tokens and keeps the existing session. It never signs in another account
 * or changes the user's name/email.
 */
@Injectable()
export class GithubAccountLinkService {
  private readonly logger = new Logger(GithubAccountLinkService.name);

  constructor(
    private readonly github: GithubOAuthClient,
    private readonly accounts: GithubAccountsService,
    private readonly cipher: GithubTokenCipher,
    private readonly integration: GithubIntegrationConfig,
    private readonly config: ConfigService<Env, true>,
    @Inject(GithubOAuthStateStore)
    private readonly states: Pick<
      GithubOAuthStateStore,
      'saveLink' | 'consumeLink'
    >,
  ) {}

  stateCookie(): GithubOAuthStateCookie {
    return githubLinkOAuthStateCookie(this.frontendOrigin);
  }

  callbackUrl(
    protocol: string,
    host: string | undefined,
    forwardedHost?: string,
  ): string {
    return githubLinkCallbackUrl({
      configured: this.config.get('GITHUB_LINK_CALLBACK_URL', {
        infer: true,
      }),
      corsOrigin: this.frontendOrigin,
      protocol,
      host,
      forwardedHost,
      port: this.config.get('PORT', { infer: true }),
    });
  }

  async start(
    userId: string,
    returnTo: string | undefined,
    callbackUrl: string,
  ): Promise<GithubLinkStartResult> {
    const safeReturn = safeReturnTo(returnTo);
    if (
      !this.integration.isConfigured() ||
      !this.github.isConfigured() ||
      !this.cipher.isConfigured()
    ) {
      return {
        ok: false,
        redirectTo: this.resultUrl(safeReturn, 'oauth_failed'),
      };
    }
    const state = createOAuthState();
    const saved = await this.states.saveLink(
      state,
      userId,
      GITHUB_OAUTH_STATE_TTL_SECONDS * 1000,
    );
    if (!saved) {
      return {
        ok: false,
        redirectTo: this.resultUrl(safeReturn, 'oauth_failed'),
      };
    }
    return {
      ok: true,
      state,
      returnTo: safeReturn,
      authorizeUrl: this.github.authorizeUrl(state, callbackUrl),
    };
  }

  async callback(input: GithubLinkCallbackInput): Promise<string> {
    const stored = parseOAuthState(input.stateCookie);
    if (!stored || !stateMatches(stored.state, input.state)) {
      return this.resultUrl('/', 'oauth_failed');
    }
    if (!(await this.states.consumeLink(stored.state, input.userId))) {
      return this.resultUrl(stored.returnTo, 'oauth_failed');
    }
    if (input.error) {
      return this.resultUrl(
        stored.returnTo,
        input.error === 'access_denied' ? 'access_denied' : 'oauth_failed',
      );
    }
    if (!input.code) {
      return this.resultUrl(stored.returnTo, 'oauth_failed');
    }
    try {
      const tokens = await this.github.exchangeCode(
        input.code,
        input.callbackUrl,
      );
      const tokenColumns = this.cipher.encryptTokenSet(tokens);
      if (tokenColumns === null) {
        return this.resultUrl(stored.returnTo, 'oauth_failed');
      }
      const profile = await this.github.fetchUser(tokens.accessToken);
      await this.accounts.linkToUser(
        input.userId,
        { githubId: profile.id, login: profile.login },
        tokenColumns,
      );
      return this.resultUrl(stored.returnTo, 'connected');
    } catch (error) {
      this.logger.warn(
        `GitHub account link failed: ${this.describeFailure(error)}`,
      );
      if (
        error instanceof GithubAccountLinkError &&
        error.reason !== 'link_failed'
      ) {
        return this.resultUrl(stored.returnTo, error.reason);
      }
      return this.resultUrl(stored.returnTo, 'oauth_failed');
    }
  }

  /** Removes the current user's GitHub link; project connections stay. */
  async unlink(userId: string): Promise<void> {
    await this.accounts.unlinkFromUser(userId);
  }

  private get frontendOrigin(): string {
    return this.config.get('CORS_ORIGIN', { infer: true });
  }

  private resultUrl(returnTo: string, result: LinkResult): string {
    const url = new URL(safeReturnTo(returnTo), this.frontendOrigin);
    url.searchParams.set('github', result);
    return url.toString();
  }

  private describeFailure(error: unknown): string {
    if (
      error instanceof GithubOAuthError ||
      error instanceof GithubAccountLinkError ||
      error instanceof GithubTokenCipherError
    ) {
      return error.message;
    }
    if (error instanceof DrizzleQueryError) {
      return describeDatabaseError(error);
    }
    return error instanceof Error ? error.name : 'unknown error';
  }
}
