import {
  Controller,
  Get,
  NotImplementedException,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiFoundResponse,
  ApiQuery,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ErrorResponseSchema } from '../common/error.schema.js';
import { UNAUTHORIZED } from '../workspaces/api-descriptions.js';

const CALLBACK_ERRORS =
  'On failure the browser is sent to `{CORS_ORIGIN}{returnTo}` with `github=access_denied` (the person refused) or `github=oauth_failed` (GitHub is not configured, the OAuth state is missing/mismatched/already used, Redis is unavailable, GitHub failed, or this GitHub account is already linked to another user / this user has another GitHub account linked). No session is changed on failure.';

// Contract KAN-132 (ADR-0027): connect a GitHub account to an already signed-in
// user so private repository access can be checked with that user's token.
// The existing sign-in flow `GET /api/auth/github` stays separate (KAN-56);
// both endpoints need a live session and answer 302 in the real implementation.
@Controller('auth/github')
export class GithubAuthLinkController {
  @Get('link')
  @ApiQuery({
    name: 'returnTo',
    required: false,
    type: String,
    description:
      'Frontend path to return to after connecting GitHub, e.g. project settings; only a relative path is kept, anything else becomes `/`.',
  })
  @ApiFoundResponse({
    description:
      'Browser redirect to GitHub OAuth with `scope=offline_access`, which makes GitHub issue an expiring user access token and a refresh token. Sets a short-lived httpOnly state cookie bound to the current user and stores the one-time state in Redis; the user must be signed in. When GitHub is not configured or Redis cannot save the state: redirect to `{CORS_ORIGIN}{returnTo}` with `github=oauth_failed` and no cookie.',
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  startLink(
    @Query() _query: Record<string, unknown>,
    @Req() _request: Request,
    @Res() _response: Response,
  ): void {
    throw new NotImplementedException();
  }

  @Get('link/callback')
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
    description: `Browser redirect. Success: \`{CORS_ORIGIN}{returnTo}\` with \`github=connected\`; the current session stays signed in as the same user. Failure: ${CALLBACK_ERRORS} The state cookie is cleared on every callback answer.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  callback(
    @Query() _query: Record<string, unknown>,
    @Req() _request: Request,
    @Res() _response: Response,
  ): Promise<void> {
    throw new NotImplementedException();
  }
}
