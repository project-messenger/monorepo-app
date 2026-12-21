import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SignInService } from '@nestjs/authentication';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Env } from '../config/env.schema.js';
import { describeDatabaseError } from '../database/database-error.js';
import {
  GithubAccountLinkError,
  GithubAccountsService,
} from './github-accounts.service.js';
import { GithubOAuthClient, GithubOAuthError } from './github.client.js';
import {
  createOAuthState,
  githubCallbackUrl,
  githubDisplayName,
  parseOAuthState,
  pickVerifiedEmail,
  safeReturnTo,
  stateMatches,
  type GithubOAuthErrorCode,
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
  ) {}

  /** The URL GitHub sends the browser back to. */
  callbackUrl(protocol: string, host: string | undefined): string {
    return githubCallbackUrl(
      this.config.get('GITHUB_OAUTH_CALLBACK_URL', { infer: true }),
      protocol,
      host,
      this.config.get('PORT', { infer: true }),
    );
  }

  start(returnTo: string | undefined, callbackUrl: string): GithubStartResult {
    if (!this.github.isConfigured()) {
      return { ok: false, redirectTo: this.loginErrorUrl('oauth_failed') };
    }
    const state = createOAuthState();
    return {
      ok: true,
      state,
      returnTo: safeReturnTo(returnTo),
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
    if (input.error) {
      return this.loginErrorUrl(
        input.error === 'access_denied' ? 'access_denied' : 'oauth_failed',
      );
    }
    if (!input.code) {
      return this.loginErrorUrl('oauth_failed');
    }

    try {
      const token = await this.github.exchangeCode(
        input.code,
        input.callbackUrl,
      );
      const profile = await this.github.fetchUser(token);
      const emails = await this.github.fetchEmails(token);
      const email = pickVerifiedEmail(emails);
      if (!email) {
        return this.loginErrorUrl('oauth_failed');
      }
      const user = await this.accounts.findOrCreateLinked({
        githubId: profile.id,
        login: profile.login,
        name: githubDisplayName(profile),
        email,
      });
      await this.signInService.signIn(user.id, { method: 'github' });
      return this.successUrl(stored.returnTo);
    } catch (error) {
      this.logger.warn(`GitHub sign-in failed: ${this.describeFailure(error)}`);
      return this.loginErrorUrl('oauth_failed');
    }
  }

  loginErrorUrl(code: GithubOAuthErrorCode): string {
    return `${this.frontendOrigin}/login?error=${code}`;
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
