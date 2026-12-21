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
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  readCookie,
  serializeOAuthState,
  type GithubOAuthStateCookie,
} from './github-oauth.js';

const ERROR_REDIRECT =
  'Browser redirect to the frontend login page with `?error=access_denied` (the person refused) or `?error=oauth_failed` (GitHub is not configured, an OAuth state is missing/mismatched/already used, Redis is unavailable, GitHub failed, there is no verified primary email, or this user already has another GitHub account linked). When the state cookie matched and its validated `returnTo` is not `/`, the redirect also carries `&returnTo=<path>` so a repeated sign-in returns to the same page. No session cookie.';

const STATE_COOKIE_DESCRIPTION =
  '`__Host-github_oauth_state` (`Path=/`, `Secure`) when `CORS_ORIGIN` is HTTPS, or `github_oauth_state` (`Path=/api/auth/github`, `Secure` on HTTPS requests) on plain HTTP localhost';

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
    description: `Browser redirect to GitHub. Sets the short-lived httpOnly state cookie (${STATE_COOKIE_DESCRIPTION}, \`SameSite=Lax\`, 10 minutes) with the one-time state and \`returnTo\`; the state is also stored once in Redis for 10 minutes. When GitHub OAuth is not configured or Redis cannot save the state: redirect to \`{CORS_ORIGIN}/login?error=oauth_failed\` (with \`returnTo\` when it is not \`/\`) without the cookie.`,
  })
  @ApiTooManyRequestsResponse({
    standardSchema: ErrorResponseSchema,
    description: RATE_LIMITED,
  })
  async start(
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.githubAuth.start(
      queryString(query.returnTo),
      this.githubAuth.callbackUrl(
        request.protocol,
        request.get('host'),
        request.get('x-forwarded-host'),
      ),
    );
    response.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      response.redirect(HttpStatus.FOUND, result.redirectTo);
      return;
    }
    const stateCookie = this.githubAuth.stateCookie();
    response.cookie(
      stateCookie.name,
      serializeOAuthState(result.state, result.returnTo),
      {
        httpOnly: true,
        sameSite: 'lax',
        secure: this.stateCookieSecure(request, stateCookie),
        path: stateCookie.path,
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
    description:
      'Must match the state in the state cookie and the unused state saved at start.',
  })
  @ApiQuery({
    name: 'error',
    required: false,
    type: String,
    description: 'GitHub sends `access_denied` when the person cancels.',
  })
  @ApiFoundResponse({
    description: `Browser redirect. Success: \`{CORS_ORIGIN}{returnTo}\` with the session cookie set (same session as password sign-in). Failure: ${ERROR_REDIRECT} The state cookie (${STATE_COOKIE_DESCRIPTION}) is cleared on every callback answer.`,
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
    const stateCookie = this.githubAuth.stateCookie();
    const redirectTo = await this.githubAuth.callback({
      code: queryString(query.code),
      state: queryString(query.state),
      error: queryString(query.error),
      stateCookie: readCookie(request.headers.cookie, stateCookie.name),
      callbackUrl: this.githubAuth.callbackUrl(
        request.protocol,
        request.get('host'),
        request.get('x-forwarded-host'),
      ),
    });
    this.clearStateCookie(request, response, stateCookie);
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(HttpStatus.FOUND, redirectTo);
  }

  private stateCookieSecure(
    request: Request,
    stateCookie: GithubOAuthStateCookie,
  ): boolean {
    // `__Host-` requires the Secure attribute, even if a proxy hid HTTPS.
    return request.secure || stateCookie.name.startsWith('__Host-');
  }

  private clearStateCookie(
    request: Request,
    response: Response,
    stateCookie: GithubOAuthStateCookie,
  ): void {
    response.clearCookie(stateCookie.name, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.stateCookieSecure(request, stateCookie),
      path: stateCookie.path,
    });
  }
}
