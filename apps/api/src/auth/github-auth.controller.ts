import { Controller, Get, HttpStatus, Query, Req, Res } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import {
  ApiFoundResponse,
  ApiQuery,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ErrorResponseSchema } from '../common/error.schema.js';
import { RATE_LIMITED } from '../rate-limit/rate-limit.description.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { GithubAuthService } from './github-auth.service.js';
import {
  GITHUB_OAUTH_STATE_COOKIE,
  GITHUB_OAUTH_STATE_PATH,
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  readCookie,
  serializeOAuthState,
} from './github-oauth.js';

const ERROR_REDIRECT =
  'Browser redirect to the frontend login page with `?error=access_denied` (the person refused) or `?error=oauth_failed` (GitHub is not configured, the state/cookie did not match, GitHub failed, there is no verified email, or this user already has another GitHub account linked). No session cookie.';

function queryString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * "Sign in with GitHub" (KAN-56): the browser-facing half of the OAuth2 flow.
 * GitHub redirects back to `/api/auth/github/callback`; both routes answer 302
 * and never JSON. The state and the validated `returnTo` ride in a short-lived
 * httpOnly cookie, so the state GitHub returns must match the one this browser
 * started with.
 */
@Controller('auth/github')
export class GithubAuthController {
  constructor(private readonly githubAuth: GithubAuthService) {}

  @Get()
  @Public()
  @RateLimit('github-start')
  @ApiQuery({
    name: 'returnTo',
    required: false,
    type: String,
    description:
      'Frontend path to open after sign-in, e.g. `/chats`; only a relative path is kept, anything else becomes `/`.',
  })
  @ApiFoundResponse({
    description:
      'Browser redirect to GitHub. Sets the short-lived httpOnly `github_oauth_state` cookie (`SameSite=Lax`, `Secure` on HTTPS, `Path=/api/auth/github`) with the one-time state and `returnTo`. When GitHub OAuth is not configured: redirect to `{CORS_ORIGIN}/login?error=oauth_failed` without the cookie.',
  })
  @ApiTooManyRequestsResponse({
    standardSchema: ErrorResponseSchema,
    description: RATE_LIMITED,
  })
  start(
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): void {
    const result = this.githubAuth.start(
      queryString(query.returnTo),
      this.githubAuth.callbackUrl(request.protocol, request.get('host')),
    );
    response.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      response.redirect(HttpStatus.FOUND, result.redirectTo);
      return;
    }
    response.cookie(
      GITHUB_OAUTH_STATE_COOKIE,
      serializeOAuthState(result.state, result.returnTo),
      {
        httpOnly: true,
        sameSite: 'lax',
        secure: request.secure,
        path: GITHUB_OAUTH_STATE_PATH,
        maxAge: GITHUB_OAUTH_STATE_TTL_SECONDS * 1000,
      },
    );
    response.redirect(HttpStatus.FOUND, result.authorizeUrl);
  }

  @Get('callback')
  @Public()
  @RateLimit('github-callback')
  @ApiQuery({
    name: 'code',
    required: false,
    type: String,
    description: 'One-time authorization code from GitHub.',
  })
  @ApiQuery({
    name: 'state',
    required: false,
    type: String,
    description: 'Must match the state in the `github_oauth_state` cookie.',
  })
  @ApiQuery({
    name: 'error',
    required: false,
    type: String,
    description: 'GitHub sends `access_denied` when the person cancels.',
  })
  @ApiFoundResponse({
    description: `Browser redirect. Success: \`{CORS_ORIGIN}{returnTo}\` with the session cookie set (same session as password sign-in). Failure: ${ERROR_REDIRECT} The \`github_oauth_state\` cookie is cleared on every callback answer.`,
  })
  @ApiTooManyRequestsResponse({
    standardSchema: ErrorResponseSchema,
    description: RATE_LIMITED,
  })
  async callback(
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const redirectTo = await this.githubAuth.callback({
      code: queryString(query.code),
      state: queryString(query.state),
      error: queryString(query.error),
      stateCookie: readCookie(
        request.headers.cookie,
        GITHUB_OAUTH_STATE_COOKIE,
      ),
      callbackUrl: this.githubAuth.callbackUrl(
        request.protocol,
        request.get('host'),
      ),
    });
    this.clearStateCookie(request, response);
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(HttpStatus.FOUND, redirectTo);
  }

  private clearStateCookie(request: Request, response: Response): void {
    response.clearCookie(GITHUB_OAUTH_STATE_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: request.secure,
      path: GITHUB_OAUTH_STATE_PATH,
    });
  }
}
