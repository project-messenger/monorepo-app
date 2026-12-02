import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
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
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  NOT_FOUND,
  UNAUTHORIZED,
} from './api-descriptions.js';
import {
  CreateInvitationRequestSchema,
  InvitationIdSchema,
  WorkspaceInvitationSchema,
  type CreateInvitationRequest,
  type WorkspaceInvitation,
} from './invitations.schema.js';
import { InvitationsService } from './invitations.service.js';
import type { PublicUser } from '../users/users.service.js';
import { WorkspaceIdSchema } from './workspaces.schema.js';

const MEMBER_FORBIDDEN =
  'The current user is a Member: only the Owner and Admins manage invitations.';

// Contract KAN-74, implementation KAN-79 (InvitationsService). The invitations
// of one workspace as its Owner and Admins see them. The recipient's side is
// InvitationsController.
@Controller('workspaces/:id/invitations')
export class WorkspaceInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  @ApiCreatedResponse({
    standardSchema: WorkspaceInvitationSchema,
    description:
      'The invitation is created. A person with an account sees it in the app; the email with the link goes to the address in any case. The email is sent after the invitation is saved, so a mail failure does not undo it: the answer is still 201, with `emailStatus: failed` (ADR-0015).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID}`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${MEMBER_FORBIDDEN} Or an Admin invites with \`role: admin\`: only the Owner may. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The email belongs to a member already: `errorCode: already_member`. Or the email has a pending invitation to this workspace: `errorCode: invitation_pending` (cancel it to invite with another role).',
  })
  create(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Body({ schema: CreateInvitationRequestSchema })
    body: CreateInvitationRequest,
  ): Promise<WorkspaceInvitation> {
    return this.invitations.create(user, id, body);
  }

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(WorkspaceInvitationSchema),
    description:
      'Pending invitations of the workspace, newest first. Accepted, declined and cancelled ones are not listed.',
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
    description: MEMBER_FORBIDDEN,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: NOT_FOUND,
  })
  findAll(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
  ): Promise<WorkspaceInvitation[]> {
    return this.invitations.findAll(user.id, id);
  }

  @Post(':invitationId/resend')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: WorkspaceInvitationSchema,
    description:
      'A new link is issued and the email is sent again, whatever `emailStatus` was: `sending` can stay forever if the server stopped mid-send. The old link stops working. The answer carries the new `emailStatus` (ADR-0015).',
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
    description: `${MEMBER_FORBIDDEN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_FOUND} Also: no pending invitation with this id in the workspace.`,
  })
  @ApiTooManyRequestsResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'Less than 60 seconds since the last attempt for this invitation, or a second click while the first one is still sending. No `errorCode`: 429 has one meaning here.',
  })
  resend(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('invitationId', { schema: InvitationIdSchema })
    invitationId: string,
  ): Promise<WorkspaceInvitation> {
    return this.invitations.resend(user, id, invitationId);
  }

  @Delete(':invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The invitation is cancelled: its link stops working and the recipient no longer sees it.',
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
    description: `${MEMBER_FORBIDDEN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_FOUND} Also: no pending invitation with this id in the workspace.`,
  })
  cancel(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('invitationId', { schema: InvitationIdSchema })
    invitationId: string,
  ): Promise<void> {
    return this.invitations.cancel(user.id, id, invitationId);
  }
}
