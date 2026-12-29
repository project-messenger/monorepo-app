import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiForbiddenResponse,
  ApiFoundResponse,
  ApiNoContentResponse,
  ApiQuery,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ErrorResponseSchema } from '../common/error.schema.js';
import {
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  readCookie,
  serializeOAuthState,
} from '../auth/github-oauth.js';
import { RATE_LIMITED } from '../rate-limit/rate-limit.description.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import type { PublicUser } from '../users/users.service.js';
import {
  CROSS_ORIGIN_REFUSED,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import { GithubAccountLinkService } from './github-account-link.service.js';

const STATE_COOKIE_DESCRIPTION =
  '`__Host-github_link_oauth_state` (`Path=/`, `Secure`) when `CORS_ORIGIN` is HTTPS, or `github_link_oauth_state` (`Path=/api/auth/github`, `Secure` on HTTPS requests) on plain HTTP localhost';

function queryString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

// Contract KAN-139 (ADR-0027), implementation KAN-139: connect a GitHub
// account to an already signed-in user so private repository access can be
// checked with that user's token. The existing sign-in flow
// `GET /api/auth/github` stays separate (KAN-56); both endpoints here require
// a live session and answer browser redirects.
@Controller('auth/github')
export class GithubAuthLinkController {
  constructor(private readonly links: GithubAccountLinkService) {}

  @Get('link')
  @RateLimit('github-start')
  @ApiQuery({
    name: 'returnTo',
    required: false,
    type: String,
    description:
      'Frontend path to return to after connecting GitHub, e.g. project settings; only a relative path is kept, anything else becomes `/`.',
  })
  @ApiFoundResponse({
    description: `Browser redirect to GitHub OAuth with \`scope=offline_access\`, which makes GitHub issue an expiring user access token and a refresh token. Sets a short-lived httpOnly state cookie (${STATE_COOKIE_DESCRIPTION}, \`SameSite=Lax\`, 10 minutes) bound to the current user and stores the one-time state in Redis for 10 minutes. When GitHub is not configured or Redis cannot save the state: redirect to \`{CORS_ORIGIN}{returnTo}\` with \`github=oauth_failed\` and no cookie.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiTooManyRequestsResponse({
    standardSchema: ErrorResponseSchema,
    description: RATE_LIMITED,
  })
  async start(
    @CurrentUser() user: PublicUser,
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.links.start(
      user.id,
      queryString(query.returnTo),
      this.links.callbackUrl(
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
    const stateCookie = this.links.stateCookie();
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

  @Get('link/callback')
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
      'Must match the state in the state cookie and the unused state saved at start for this user.',
  })
  @ApiQuery({
    name: 'error',
    required: false,
    type: String,
    description: 'GitHub sends `access_denied` when the person cancels.',
  })
  @ApiFoundResponse({
    description:
      'Browser redirect. Success: `{CORS_ORIGIN}{returnTo}` with `github=connected`; the current session stays signed in as the same user. Failure: `{CORS_ORIGIN}{returnTo}` with `github=access_denied` (the person refused), `github=account_linked_elsewhere` (this GitHub account is already linked to another user), `github=another_account_linked` (this user already has another GitHub account linked), or `github=oauth_failed` (GitHub is not configured, the OAuth state is missing/mismatched/already used, Redis is unavailable, GitHub failed, or the link could not be stored). No session is changed on failure. The state cookie is cleared on every callback answer.',
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiTooManyRequestsResponse({
    standardSchema: ErrorResponseSchema,
    description: RATE_LIMITED,
  })
  async callback(
    @CurrentUser() user: PublicUser,
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const stateCookie = this.links.stateCookie();
    const redirectTo = await this.links.callback({
      userId: user.id,
      code: queryString(query.code),
      state: queryString(query.state),
      error: queryString(query.error),
      stateCookie: readCookie(request.headers.cookie, stateCookie.name),
      callbackUrl: this.links.callbackUrl(
        request.protocol,
        request.get('host'),
        request.get('x-forwarded-host'),
      ),
    });
    this.clearStateCookie(request, response, stateCookie);
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(HttpStatus.FOUND, redirectTo);
  }

  @Delete('link')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The current user’s GitHub account link and stored GitHub tokens are deleted. Also 204 when no GitHub account is linked. The session stays signed in; project repository connections, webhooks and notifications keep working because they use the GitHub App installation.',
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  unlink(@CurrentUser() user: PublicUser): Promise<void> {
    return this.links.unlink(user.id);
  }

  private stateCookieSecure(
    request: Request,
    stateCookie: { name: string },
  ): boolean {
    return request.secure || stateCookie.name.startsWith('__Host-');
  }

  private clearStateCookie(
    request: Request,
    response: Response,
    stateCookie: { name: string; path: string },
  ): void {
    response.clearCookie(stateCookie.name, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.stateCookieSecure(request, stateCookie),
      path: stateCookie.path,
    });
  }
}
