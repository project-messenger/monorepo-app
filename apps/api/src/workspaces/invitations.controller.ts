import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotImplementedException,
  Param,
  Post,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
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
import { WorkspaceSchema, type Workspace } from './workspaces.schema.js';

const INVITATION_NOT_FOUND =
  'No pending invitation with this id for the current user (also when it was cancelled, accepted or declined).';
const TOKEN_NOT_FOUND =
  'The link is not valid: no such token, or the invitation was cancelled, accepted or declined.';
const BAD_TOKEN =
  'The token in the path is too short, too long or not base64url: `ValidationErrorResponse` with `errorCode: validation_failed`.';

// KAN-74: only the contract (501). The recipient's side of invitations:
// - by id — a signed-in user sees the invitations to their email in the app;
// - by token — the link from the email (KAN-76) works before signing in.
// `GET by-token/{token}` and `POST by-token/{token}/register` need no session;
// everything else does (ADR-0013).
@Controller('invitations')
export class InvitationsController {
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
  findMine(): IncomingInvitation[] {
    throw new NotImplementedException();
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
    @Param('invitationId', { schema: InvitationIdSchema })
    _invitationId: string,
  ): Workspace {
    throw new NotImplementedException();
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
    @Param('invitationId', { schema: InvitationIdSchema })
    _invitationId: string,
  ): void {
    throw new NotImplementedException();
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
    @Param('token', { schema: InvitationTokenSchema }) _token: string,
  ): InvitationPreview {
    throw new NotImplementedException();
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
    @Param('token', { schema: InvitationTokenSchema }) _token: string,
  ): Workspace {
    throw new NotImplementedException();
  }

  @Post('by-token/:token/register')
  @Public()
  @ApiCreatedResponse({
    standardSchema: UserSchema,
    description:
      'The account is created with the email from the invitation and signed in (the session cookie is set), and it is a member of the workspace. No email code is asked: the link already proves the mailbox. No session needed.',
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
  registerByToken(
    @Param('token', { schema: InvitationTokenSchema }) _token: string,
    @Body({ schema: RegisterByInvitationRequestSchema })
    _body: RegisterByInvitationRequest,
  ): User {
    throw new NotImplementedException();
  }
}
