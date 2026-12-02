import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
  type ValidationErrorResponse,
} from '../common/error.schema.js';
import type { PublicUser } from '../users/users.service.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  NOT_FOUND,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import { WorkspaceIdSchema } from '../workspaces/workspaces.schema.js';
import {
  ConversationIdSchema,
  DirectMessageSchema,
  MessageHistoryQuerySchema,
  MessagePageSchema,
  OpenDirectMessageRequestSchema,
  type DirectMessage,
  type MessageHistoryQuery,
  type MessagePage,
  type OpenDirectMessageRequest,
} from './conversations.schema.js';
import { ConversationsService } from './conversations.service.js';
import { MessagesService } from './messages.service.js';

// KAN-96, ADR-0019. Every endpoint needs a session (ADR-0013). New messages
// are sent and received over WebSocket (`message:send`, `message:new`).
@Controller()
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
  ) {}

  @Post('workspaces/:id/direct-messages')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: DirectMessageSchema,
    description:
      'The direct conversation with the member: the existing one, or a new one without messages. Calling again returns the same conversation, with its current data (e.g. `lastMessageAt`).',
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
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_FOUND} Also: \`userId\` is not a member of this workspace.`,
  })
  openDirectMessage(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Body({ schema: OpenDirectMessageRequestSchema })
    body: OpenDirectMessageRequest,
  ): Promise<DirectMessage> {
    // `===` is safe: idSchema lower-cases `userId`, as PostgreSQL returns
    // `user.id` (src/common/id.schema.ts).
    if (body.userId === user.id) throw directMessageToSelf();
    return this.conversations.openDirectMessage(user.id, id, body.userId);
  }

  @Get('workspaces/:id/direct-messages')
  @ApiOkResponse({
    standardSchema: z.array(DirectMessageSchema),
    description:
      'The current user’s direct conversations in the workspace, the latest message first; a conversation without messages by when it was opened. Includes conversations with people who have left the workspace (`otherUser.isMember: false`, read-only).',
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
  findDirectMessages(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
  ): Promise<DirectMessage[]> {
    return this.conversations.findDirectMessages(user.id, id);
  }

  @Get('conversations/:id/messages')
  @ApiOkResponse({
    standardSchema: MessagePageSchema,
    description:
      'A page of history, oldest first: the latest messages, or those before `beforeSeq`.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`beforeSeq\` is not a decimal number, or \`limit\` is not 1–100.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'No such conversation, or the current user is not in it or no longer a member of its workspace. One answer for all.',
  })
  findMessages(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Query({ schema: MessageHistoryQuerySchema }) query: MessageHistoryQuery,
  ): Promise<MessagePage> {
    return this.messages.findPage(user.id, id, query);
  }
}

// Same shape as a 400 of the validation pipe (src/common/validation.ts), so the
// client shows it like any other invalid value.
function directMessageToSelf() {
  const body: ValidationErrorResponse = {
    statusCode: 400,
    message: 'Validation failed',
    error: 'Bad Request',
    errorCode: 'validation_failed',
    errors: [
      {
        path: 'userId',
        code: 'custom',
        message: 'Must be another member, not the current user',
      },
    ],
  };
  return new BadRequestException(body);
}
