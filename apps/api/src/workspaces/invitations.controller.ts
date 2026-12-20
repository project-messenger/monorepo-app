import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { RATE_LIMITED } from '../rate-limit/rate-limit.description.js';
import { RateLimit } from '../rate-limit/rate-limit.decorator.js';
import { UserSchema, type User } from '../auth/auth.schema.js';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  UNAUTHORIZED,
} from './api-descriptions.js';
import {
  IncomingInvitationSchema,
  InvitationIdSchema,
  InvitationPreviewSchema,
  InvitationTokenSchema,
  RegisterByInvitationRequestSchema,
  type IncomingInvitation,
  type InvitationPreview,
  type RegisterByInvitationRequest,
} from './invitations.schema.js';
import { InvitationsService } from './invitations.service.js';
import type { PublicUser } from '../users/users.service.js';
import { WorkspaceSchema, type Workspace } from './workspaces.schema.js';

const INVITATION_NOT_FOUND =
  'No pending invitation with this id for the current user (also when it was cancelled, accepted or declined).';
const TOKEN_NOT_FOUND =
  'The link is not valid: no such token, or the invitation was cancelled, accepted or declined.';
const BAD_TOKEN =
  'The token in the path is too short, too long or not base64url: `ValidationErrorResponse` with `errorCode: validation_failed`.';

// Contract KAN-74, implementation KAN-79 (InvitationsService). The recipient's
// side of invitations:
// - by id — a signed-in user sees the invitations to their email in the app;
// - by token — the link from the email (KAN-76) works before signing in.
// `GET by-token/{token}` and `POST by-token/{token}/register` need no session;
// everything else does (ADR-0013).
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(IncomingInvitationSchema),
    description:
      'Pending invitations to the current user’s email, newest first. Empty when there are none.',
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  findMine(@CurrentUser() user: PublicUser): Promise<IncomingInvitation[]> {
    return this.invitations.findMine(user);
  }

  @Post(':invitationId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: WorkspaceSchema,
    description:
      'The current user is a member now, with the role from the invitation. The answer is the workspace with that role.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_ID,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: INVITATION_NOT_FOUND,
  })
  accept(
    @CurrentUser() user: PublicUser,
    @Param('invitationId', { schema: InvitationIdSchema })
    invitationId: string,
  ): Promise<Workspace> {
    return this.invitations.accept(user, invitationId);
  }

  @Post(':invitationId/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The invitation is declined. The workspace can invite this email again later.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_ID,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: INVITATION_NOT_FOUND,
  })
  decline(
    @CurrentUser() user: PublicUser,
    @Param('invitationId', { schema: InvitationIdSchema })
    invitationId: string,
  ): Promise<void> {
    return this.invitations.decline(user, invitationId);
  }

  @Get('by-token/:token')
  @Public()
  @ApiOkResponse({
    standardSchema: InvitationPreviewSchema,
    description:
      'What the link page shows. No session needed: the person may have no account yet.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_TOKEN,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: TOKEN_NOT_FOUND,
  })
  preview(
    @Param('token', { schema: InvitationTokenSchema }) token: string,
  ): Promise<InvitationPreview> {
    return this.invitations.preview(token);
  }

  @Post('by-token/:token/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: WorkspaceSchema,
    description:
      'The signed-in user is a member now, with the role from the invitation.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_TOKEN,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `The invitation is for another email than the signed-in account’s: \`errorCode: invitation_email_mismatch\`. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: TOKEN_NOT_FOUND,
  })
  acceptByToken(
    @CurrentUser() user: PublicUser,
    @Param('token', { schema: InvitationTokenSchema }) token: string,
  ): Promise<Workspace> {
    return this.invitations.acceptByToken(user, token);
  }

  @Post('by-token/:token/register')
  @Public()
  @RateLimit('invitation-register')
  @ApiCreatedResponse({
    standardSchema: UserSchema,
    description:
      'The account is created with the email from the invitation and signed in (the session cookie is set), and it is a member of the workspace. No email code is asked: the link already proves the mailbox. No session needed. Rare case: if starting the session fails after the account is created, the answer is a 5xx error, yet the account and the membership exist and the link answers 404 from then on — on a 5xx, offer the user to sign in.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_TOKEN}`,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: TOKEN_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The invitation email has an account already: `errorCode: email_taken`. Sign in and accept the invitation instead.',
  })
  @ApiTooManyRequestsResponse({
    standardSchema: ErrorResponseSchema,
    description: RATE_LIMITED,
  })
  registerByToken(
    @Param('token', { schema: InvitationTokenSchema }) token: string,
    @Body({ schema: RegisterByInvitationRequestSchema })
    body: RegisterByInvitationRequest,
  ): Promise<User> {
    return this.invitations.registerByToken(token, body);
  }
}
