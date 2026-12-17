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
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import { PROJECT_NOT_FOUND } from '../projects/api-descriptions.js';
import { ProjectIdSchema } from '../projects/projects.schema.js';
import type { PublicUser } from '../users/users.service.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import { UserIdSchema } from '../workspaces/members.schema.js';
import { WorkspaceIdSchema } from '../workspaces/workspaces.schema.js';
import { ChannelsService } from './channels.service.js';
import {
  AddChannelMemberRequestSchema,
  ChannelIdSchema,
  ChannelMemberSchema,
  ChannelSchema,
  CreateChannelRequestSchema,
  type AddChannelMemberRequest,
  type Channel,
  type ChannelMember,
  type CreateChannelRequest,
} from './conversations.schema.js';

const NOT_PROJECT_ADMIN =
  'The current user is not a Project Admin of this project: a Developer, or a workspace Owner or Admin who has not joined it.';

const JOIN_PROJECT =
  'A workspace Owner or Admin who has not joined the project.';

const CHANNEL_NOT_FOUND = `${PROJECT_NOT_FOUND} Also: no such channel in this project.`;

const NOT_A_MEMBER_CHANNEL = `${CHANNEL_NOT_FOUND} Also: for a Developer, a closed channel they are not in is answered like a missing one.`;

// KAN-106. Project channels: open and closed, their cards, joining a closed
// channel as a Project Admin, inviting and removing members. Who may do what —
// docs/permissions.md, "Каналы проекта: открытые и закрытые". Messages use the
// same conversation routes and WebSocket events as direct messages.
@Controller('workspaces/:id/projects/:projectId/channels')
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(ChannelSchema),
    description:
      'The channels of the project the current user may see, oldest first. A Project Admin sees every channel (a closed one they have not joined has `isMember: false`); a Developer sees open channels and the closed ones they are in.',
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
    description: JOIN_PROJECT,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  findAll(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
  ): Promise<Channel[]> {
    return this.channels.findAll(user.id, id, projectId);
  }

  @Post()
  @ApiCreatedResponse({
    standardSchema: ChannelSchema,
    description:
      'The channel is created. Only a Project Admin. An open channel includes every project member at once; a closed one only its creator (`isMember: true`).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`name\` is empty after trim or longer than 100 characters.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_PROJECT_ADMIN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'Another channel of the project has this name in any case, open or closed: `errorCode: channel_name_taken`.',
  })
  create(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Body({ schema: CreateChannelRequestSchema }) body: CreateChannelRequest,
  ): Promise<Channel> {
    return this.channels.create(user.id, id, projectId, body);
  }

  @Get(':channelId')
  @ApiOkResponse({
    standardSchema: ChannelSchema,
    description:
      'The channel card. A Project Admin sees every closed channel of the project (`isMember` tells whether they are in it); a Developer sees only open channels and closed ones they are in.',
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
    description: JOIN_PROJECT,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: NOT_A_MEMBER_CHANNEL,
  })
  findOne(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('channelId', { schema: ChannelIdSchema }) channelId: string,
  ): Promise<Channel> {
    return this.channels.findOne(user.id, id, projectId, channelId);
  }

  @Post(':channelId/join')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: ChannelSchema,
    description:
      'The Project Admin joined the closed channel; a system message "X присоединился" appears in it as `message:new`.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: the channel is open: only a closed channel may be joined.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `Only a Project Admin may join a closed channel. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: NOT_A_MEMBER_CHANNEL,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The current user is in the channel already: `errorCode: already_channel_member`.',
  })
  join(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('channelId', { schema: ChannelIdSchema }) channelId: string,
  ): Promise<Channel> {
    return this.channels.join(user.id, id, projectId, channelId);
  }

  @Post(':channelId/members')
  @ApiCreatedResponse({
    standardSchema: ChannelMemberSchema,
    description:
      'The user is added to the closed channel (they must be a member of the same project); a system message "X присоединился" appears in it.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: the channel is open and includes every project member already.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_PROJECT_ADMIN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${CHANNEL_NOT_FOUND} Also: the user is not a member of this project.`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The user is in the channel already: `errorCode: already_channel_member`.',
  })
  addMember(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('channelId', { schema: ChannelIdSchema }) channelId: string,
    @Body({ schema: AddChannelMemberRequestSchema })
    body: AddChannelMemberRequest,
  ): Promise<ChannelMember> {
    return this.channels.addMember(
      user.id,
      id,
      projectId,
      channelId,
      body.userId,
    );
  }

  @Delete(':channelId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The member is removed from the closed channel, themselves included; the channel stays even when it becomes empty. Adds a system message; the removed user’s sockets leave the channel room.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: the channel is open: its members follow the project membership.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_PROJECT_ADMIN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${CHANNEL_NOT_FOUND} Also: the user is not in this channel.`,
  })
  removeMember(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('channelId', { schema: ChannelIdSchema }) channelId: string,
    @Param('userId', { schema: UserIdSchema }) userId: string,
  ): Promise<void> {
    return this.channels.removeMember(
      user.id,
      id,
      projectId,
      channelId,
      userId,
    );
  }
}
