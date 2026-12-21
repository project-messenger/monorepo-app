import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SignInService } from '@nestjs/authentication';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Env } from '../config/env.schema.js';
import { describeDatabaseError } from '../database/database-error.js';
import {
  GithubAccountLinkError,
  GithubAccountsService,
} from './github-accounts.service.js';
import { GithubOAuthStateStore } from './github-oauth-state.store.js';
import { GithubOAuthClient, GithubOAuthError } from './github.client.js';
import { GithubTokenCipher } from './github-token-cipher.js';
import {
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  createOAuthState,
  githubCallbackUrl,
  githubDisplayName,
  githubOAuthStateCookie,
  parseOAuthState,
  pickPrimaryVerifiedEmail,
  safeReturnTo,
  stateMatches,
  type GithubOAuthErrorCode,
  type GithubOAuthStateCookie,
} from './github-oauth.js';

export type GithubStartResult =
  | {
      ok: true;
      state: string;
      returnTo: string;
      authorizeUrl: string;
    }
  | { ok: false; redirectTo: string };

export interface GithubCallbackInput {
  code?: string;
  state?: string;
  error?: string;
  stateCookie?: string;
  callbackUrl: string;
}

/**
 * "Sign in with GitHub" (KAN-56). `AuthController` only handles HTTP, cookies
 * and redirects; this service validates the OAuth state, talks to GitHub,
 * finds or creates the user and starts the usual session through
 * `SignInService` (the same cookie as password sign-in, ADR-0013).
 */
@Injectable()
export class GithubAuthService {
  private readonly logger = new Logger(GithubAuthService.name);

  constructor(
    private readonly github: GithubOAuthClient,
    private readonly accounts: GithubAccountsService,
    private readonly signInService: SignInService,
    private readonly config: ConfigService<Env, true>,
    @Inject(GithubOAuthStateStore)
    private readonly states: Pick<GithubOAuthStateStore, 'save' | 'consume'>,
    @Inject(GithubTokenCipher)
    private readonly tokenCipher: Pick<GithubTokenCipher, 'encryptTokenSet'>,
  ) {}

  /** State cookie name and path for the current frontend origin. */
  stateCookie(): GithubOAuthStateCookie {
    return githubOAuthStateCookie(this.frontendOrigin);
  }

  /** The URL GitHub sends the browser back to. */
  callbackUrl(
    protocol: string,
    host: string | undefined,
    forwardedHost?: string,
  ): string {
    return githubCallbackUrl({
      configured: this.config.get('GITHUB_OAUTH_CALLBACK_URL', {
        infer: true,
      }),
      corsOrigin: this.config.get('CORS_ORIGIN', { infer: true }),
      protocol,
      host,
      forwardedHost,
      port: this.config.get('PORT', { infer: true }),
    });
  }

  async start(
    returnTo: string | undefined,
    callbackUrl: string,
  ): Promise<GithubStartResult> {
    const safeReturn = safeReturnTo(returnTo);
    if (!this.github.isConfigured()) {
      return {
        ok: false,
        redirectTo: this.loginErrorUrl('oauth_failed', safeReturn),
      };
    }
    const state = createOAuthState();
    const saved = await this.states.save(
      state,
      GITHUB_OAUTH_STATE_TTL_SECONDS * 1000,
    );
    if (!saved) {
      // Without the one-time record we cannot reject a replayed state later,
      // so a failed Redis write denies sign-in before it starts.
      return {
        ok: false,
        redirectTo: this.loginErrorUrl('oauth_failed', safeReturn),
      };
    }
    return {
      ok: true,
      state,
      returnTo: safeReturn,
      authorizeUrl: this.github.authorizeUrl(state, callbackUrl),
    };
  }

  /**
   * Completes the callback and returns the frontend URL to redirect to. A
   * failed sign-in still redirects to the login page with `?error=…`; it
   * never throws to the client with details.
   */
  async callback(input: GithubCallbackInput): Promise<string> {
    const stored = parseOAuthState(input.stateCookie);
    if (!stored || !stateMatches(stored.state, input.state)) {
      return this.loginErrorUrl('oauth_failed');
    }
    // The state is one-time even when the person cancels or GitHub answers
    // with an error: consume it before looking at the error or code.
    if (!(await this.states.consume(stored.state))) {
      return this.loginErrorUrl('oauth_failed', stored.returnTo);
    }
    if (input.error) {
      return this.loginErrorUrl(
        input.error === 'access_denied' ? 'access_denied' : 'oauth_failed',
        stored.returnTo,
      );
    }
    if (!input.code) {
      return this.loginErrorUrl('oauth_failed', stored.returnTo);
    }

    try {
      const tokens = await this.github.exchangeCode(
        input.code,
        input.callbackUrl,
      );
      const tokenColumns =
        this.tokenCipher.encryptTokenSet(tokens) ?? undefined;
      const profile = await this.github.fetchUser(tokens.accessToken);
      const emails = await this.github.fetchEmails(tokens.accessToken);
      const email = pickPrimaryVerifiedEmail(emails);
      if (!email) {
        return this.loginErrorUrl('oauth_failed', stored.returnTo);
      }
      const user = await this.accounts.findOrCreateLinked(
        {
          githubId: profile.id,
          login: profile.login,
          name: githubDisplayName(profile),
          email,
        },
        tokenColumns,
      );
      await this.signInService.signIn(user.id, { method: 'github' });
      return this.successUrl(stored.returnTo);
    } catch (error) {
      this.logger.warn(`GitHub sign-in failed: ${this.describeFailure(error)}`);
      return this.loginErrorUrl('oauth_failed', stored.returnTo);
    }
  }

  loginErrorUrl(code: GithubOAuthErrorCode, returnTo?: string): string {
    const url = new URL('/login', this.frontendOrigin);
    url.searchParams.set('error', code);
    const safe = returnTo ? safeReturnTo(returnTo) : '/';
    if (safe !== '/') url.searchParams.set('returnTo', safe);
    return url.toString();
  }

  private get frontendOrigin(): string {
    return this.config.get('CORS_ORIGIN', { infer: true });
  }

  private successUrl(returnTo: string): string {
    return `${this.frontendOrigin}${safeReturnTo(returnTo)}`;
  }

  /** Safe for logs: a fixed message or the driver's message, never values. */
  private describeFailure(error: unknown): string {
    if (
      error instanceof GithubOAuthError ||
      error instanceof GithubAccountLinkError
    ) {
      return error.message;
    }
    if (error instanceof DrizzleQueryError) {
      return describeDatabaseError(error);
    }
    return error instanceof Error ? error.name : 'unknown error';
  }
}
