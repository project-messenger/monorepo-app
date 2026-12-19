import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import type { PublicUser } from '../users/users.service.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  NOT_FOUND,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import { UserIdSchema } from '../workspaces/members.schema.js';
import { WorkspaceIdSchema } from '../workspaces/workspaces.schema.js';
import { GroupsService } from './groups.service.js';
import {
  AddGroupMemberRequestSchema,
  CreateGroupRequestSchema,
  GroupIdSchema,
  GroupMemberSchema,
  GroupSchema,
  UpdateGroupRequestSchema,
  type AddGroupMemberRequest,
  type CreateGroupRequest,
  type Group,
  type GroupMember,
  type UpdateGroupRequest,
} from './conversations.schema.js';

const GROUP_NOT_FOUND = `${NOT_FOUND} Also: no such group in this workspace, or the current user is not a participant of it.`;

const NOT_GROUP_OWNER =
  'The current user is not the owner of this group: only the owner changes its name and members. A non-participant gets 404, not 403.';

// KAN-107. Group conversations of a workspace: creating with participants,
// listing my groups, the card, renaming, adding/removing participants and
// leaving. Messages use the same conversation routes (`GET
// /conversations/{id}/messages`) and WebSocket events as direct messages and
// channels.
@Controller('workspaces/:id/groups')
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(GroupSchema),
    description:
      'The current user’s groups in the workspace, the latest message first (a group without messages by when it was created), with their participants.',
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
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
  ): Promise<Group[]> {
    return this.groups.findAll(user.id, id);
  }

  @Post()
  @ApiCreatedResponse({
    standardSchema: GroupSchema,
    description:
      'The group is created in one transaction: the current user is its owner and a participant, `participantIds` are added from the same workspace (0–99, so the group has 1–100 participants). No system messages are written on creation.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`name\` is longer than 100 characters after trim or contains NUL; \`participantIds\` has more than 99 entries, repeats a user, or contains the current user; \`name\` and \`participantIds\` may be omitted or empty.`,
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
    description: `${NOT_FOUND} Also: one of \`participantIds\` is not a member of this workspace.`,
  })
  create(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Body({ schema: CreateGroupRequestSchema }) body: CreateGroupRequest,
  ): Promise<Group> {
    return this.groups.create(user.id, id, body);
  }

  @Get(':groupId')
  @ApiOkResponse({
    standardSchema: GroupSchema,
    description:
      'The group card with all participants, readable only by a participant.',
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
    description: GROUP_NOT_FOUND,
  })
  findOne(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('groupId', { schema: GroupIdSchema }) groupId: string,
  ): Promise<Group> {
    return this.groups.findOne(user.id, id, groupId);
  }

  @Patch(':groupId')
  @ApiOkResponse({
    standardSchema: GroupSchema,
    description:
      'The owner changed or cleared the group’s name (`name: null` or an empty string clears it).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`name\` is longer than 100 characters after trim or contains NUL.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_GROUP_OWNER} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: GROUP_NOT_FOUND,
  })
  update(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('groupId', { schema: GroupIdSchema }) groupId: string,
    @Body({ schema: UpdateGroupRequestSchema }) body: UpdateGroupRequest,
  ): Promise<Group> {
    return this.groups.update(user.id, id, groupId, body);
  }

  @Post(':groupId/members')
  @ApiCreatedResponse({
    standardSchema: GroupMemberSchema,
    description:
      'The owner added a workspace member to the group; a system message "X присоединился" appears in it as `message:new`, and the member’s sockets join the room.',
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
    description: `${NOT_GROUP_OWNER} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GROUP_NOT_FOUND} Also: the user to add is not a member of this workspace.`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The user is in the group already: `errorCode: already_group_member`. Or the group has 100 participants already: `errorCode: group_member_limit`.',
  })
  addMember(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('groupId', { schema: GroupIdSchema }) groupId: string,
    @Body({ schema: AddGroupMemberRequestSchema })
    body: AddGroupMemberRequest,
  ): Promise<GroupMember> {
    return this.groups.addMember(user.id, id, groupId, body.userId);
  }

  @Delete(':groupId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The owner removed a participant from the group. They lose access completely; a system message appears and their sockets leave the room.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: the owner cannot remove themselves here; use POST …/leave.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_GROUP_OWNER} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GROUP_NOT_FOUND} Also: the user is not a participant of this group.`,
  })
  removeMember(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('groupId', { schema: GroupIdSchema }) groupId: string,
    @Param('userId', { schema: UserIdSchema }) userId: string,
  ): Promise<void> {
    return this.groups.removeMember(user.id, id, groupId, userId);
  }

  @Post(':groupId/leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The current user left the group. Ownership passes to the earliest remaining participant, ordered by `joinedAt` then `userId` (participants created together have the same `joinedAt`); the last participant leaving deletes the group. Adds a system message "X покинул группу" when someone remains.',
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
    description: GROUP_NOT_FOUND,
  })
  leave(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('groupId', { schema: GroupIdSchema }) groupId: string,
  ): Promise<void> {
    return this.groups.leave(user.id, id, groupId);
  }
}
