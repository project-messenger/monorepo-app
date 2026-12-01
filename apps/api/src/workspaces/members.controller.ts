import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotImplementedException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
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
  TransferOwnershipRequestSchema,
  UpdateMemberRoleRequestSchema,
  UserIdSchema,
  WorkspaceMemberSchema,
  type TransferOwnershipRequest,
  type UpdateMemberRoleRequest,
  type WorkspaceMember,
} from './members.schema.js';
import {
  WorkspaceIdSchema,
  WorkspaceSchema,
  type Workspace,
} from './workspaces.schema.js';

const MEMBER_NOT_FOUND = `${NOT_FOUND} Also: the user in the path is not a member of this workspace.`;

// KAN-74: only the contract, like WorkspacesController (KAN-73). Every endpoint
// validates its input and answers 501 until the implementation lands. All of
// them need a session (ADR-0013). Who may do what — docs/permissions.md.
@Controller('workspaces/:id')
export class MembersController {
  @Get('members')
  @ApiOkResponse({
    standardSchema: z.array(WorkspaceMemberSchema),
    description:
      'All members of the workspace with their roles. Every member may see the list.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_ID,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: NOT_FOUND,
  })
  findAll(
    @Param('id', { schema: WorkspaceIdSchema }) _id: string,
  ): WorkspaceMember[] {
    throw new NotImplementedException();
  }

  @Patch('members/:userId')
  @ApiOkResponse({
    standardSchema: WorkspaceMemberSchema,
    description: 'The member’s role is changed.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} \`role: owner\` is not accepted: the Owner changes only by transferring ownership.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `The current user is not the Owner: only the Owner changes roles. Or the target is the Owner: their role changes only by transferring ownership. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: MEMBER_NOT_FOUND,
  })
  updateRole(
    @Param('id', { schema: WorkspaceIdSchema }) _id: string,
    @Param('userId', { schema: UserIdSchema }) _userId: string,
    @Body({ schema: UpdateMemberRoleRequestSchema })
    _body: UpdateMemberRoleRequest,
  ): WorkspaceMember {
    throw new NotImplementedException();
  }

  @Delete('members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The member is removed from the workspace. To leave yourself, use `POST /workspaces/{id}/leave`.',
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
    description: `Not allowed for the current user: a Member removes nobody, an Admin removes only Members, the Owner cannot be removed (also not by themselves). Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: MEMBER_NOT_FOUND,
  })
  removeMember(
    @Param('id', { schema: WorkspaceIdSchema }) _id: string,
    @Param('userId', { schema: UserIdSchema }) _userId: string,
  ): void {
    throw new NotImplementedException();
  }

  @Post('leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'The current user is no longer a member of the workspace.',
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
    description: NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The current user is the Owner: `errorCode: owner_cannot_leave`. Transfer ownership or delete the workspace first.',
  })
  leave(@Param('id', { schema: WorkspaceIdSchema }) _id: string): void {
    throw new NotImplementedException();
  }

  @Post('transfer-ownership')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: WorkspaceSchema,
    description:
      'The chosen member is the Owner now; the former Owner becomes a Member. The answer is the workspace with the current user’s new role (`member`).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`userId\` is the current user.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `The current user is not the Owner. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_FOUND} Also: \`userId\` is not a member of this workspace.`,
  })
  transferOwnership(
    @Param('id', { schema: WorkspaceIdSchema }) _id: string,
    @Body({ schema: TransferOwnershipRequestSchema })
    _body: TransferOwnershipRequest,
  ): Workspace {
    throw new NotImplementedException();
  }
}
