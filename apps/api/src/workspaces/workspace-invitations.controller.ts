import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotImplementedException,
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
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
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
import { WorkspaceIdSchema } from './workspaces.schema.js';

const MEMBER_FORBIDDEN =
  'The current user is a Member: only the Owner and Admins manage invitations.';

// KAN-74: only the contract (501). The invitations of one workspace as its
// Owner and Admins see them. The recipient's side is InvitationsController.
@Controller('workspaces/:id/invitations')
export class WorkspaceInvitationsController {
  @Post()
  @ApiCreatedResponse({
    standardSchema: WorkspaceInvitationSchema,
    description:
      'The invitation is created. A person with an account sees it in the app; the email with the link goes to the address in any case (KAN-76).',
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
    @Param('id', { schema: WorkspaceIdSchema }) _id: string,
    @Body({ schema: CreateInvitationRequestSchema })
    _body: CreateInvitationRequest,
  ): WorkspaceInvitation {
    throw new NotImplementedException();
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
    @Param('id', { schema: WorkspaceIdSchema }) _id: string,
  ): WorkspaceInvitation[] {
    throw new NotImplementedException();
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
    @Param('id', { schema: WorkspaceIdSchema }) _id: string,
    @Param('invitationId', { schema: InvitationIdSchema })
    _invitationId: string,
  ): void {
    throw new NotImplementedException();
  }
}
