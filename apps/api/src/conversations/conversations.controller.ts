import { MessageIdSchema, type Message } from '@app/shared';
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
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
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
  ConversationReadStateSchema,
  DirectMessageSchema,
  EditMessageRequestSchema,
  MarkConversationReadRequestSchema,
  MessageHistoryQuerySchema,
  MessagePageSchema,
  MarkThreadReadRequestSchema,
  MessageReactionRequestSchema,
  MessageSchema,
  OpenDirectMessageRequestSchema,
  PinnedMessageSchema,
  SelfChatSchema,
  ThreadStateSchema,
  type ConversationReadState,
  type DirectMessage,
  type EditMessageRequest,
  type MarkConversationReadRequest,
  type MessageHistoryQuery,
  type MessagePage,
  type MarkThreadReadRequest,
  type MessageReactionRequest,
  type OpenDirectMessageRequest,
  type PinnedMessage,
  type SelfChat,
  type ThreadState,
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
    return this.conversations.openDirectMessage(user.id, id, body.userId);
  }

  @Get('workspaces/:id/self-chat')
  @ApiOkResponse({
    standardSchema: SelfChatSchema,
    description:
      'The current user’s personal conversation with themselves (“Избранное”): the existing one, or a new one without messages, created lazily. Calling again returns the same conversation with its current data. Only its owner may read and write it.',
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
  openSelfChat(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
  ): Promise<SelfChat> {
    return this.conversations.openSelfChat(user.id, id);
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

  @Patch('conversations/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: ConversationReadStateSchema,
    description:
      'The conversation is marked read up to `lastReadSeq` (KAN-150). The value is clamped to the conversation’s current `lastSeq` and never decreases the current mark; repeating the same or a smaller value is idempotent and returns the current state. When the mark grows, all the current user’s connections get `conversation:read_updated` in `user:<userId>` after commit; other participants get nothing.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`lastReadSeq\` is not a decimal bigint string.`,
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
    description:
      'No such conversation, or the current user is not in it or no longer a member of its workspace. One answer for all.',
  })
  markRead(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Body({ schema: MarkConversationReadRequestSchema })
    body: MarkConversationReadRequest,
  ): Promise<ConversationReadState> {
    return this.conversations.markRead(user.id, id, body.lastReadSeq);
  }

  @Get('conversations/:id/pins')
  @ApiOkResponse({
    standardSchema: z.array(PinnedMessageSchema),
    description:
      'The conversation’s pinned messages (KAN-152), newest pin first (`pinnedAt` descending, then `messageId` descending). Only live user and integration messages are returned. Pins are available in channels, DMs and groups; a self chat answers `409 pins_not_supported`.',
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
    description:
      'No such conversation, or the current user is not in it or no longer a member of its workspace (including a closed channel the user is not in, or a foreign conversation). One answer for all.',
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The conversation is a self chat: pinned messages are not supported there (`errorCode: pins_not_supported`).',
  })
  findPinnedMessages(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
  ): Promise<PinnedMessage[]> {
    return this.messages.findPinned(user.id, id);
  }

  @Get('conversations/:id/messages')
  @ApiOkResponse({
    standardSchema: MessagePageSchema,
    description:
      'A page of the root messages’ history, oldest first: the latest roots, or those before `beforeSeq`. Replies are not included; read a root’s thread with `GET /api/conversations/{id}/messages/{messageId}/replies`.',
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

  @Patch('conversations/:id/messages/:messageId')
  @ApiOkResponse({
    standardSchema: MessageSchema,
    description:
      'The message was edited: `text`, `mentions` and `editedAt` are updated, `seq`, `createdAt`, `parentId`, `replyToMessageId`, `replyTo`, `savedFrom` and the thread summary stay. Mentioned users must be participants with access to the conversation (else 400 `validation_failed` with path `text`; a saved copy keeps stored mentions from its source without re-checking access or notifying). `changeSeq` gets the next number of the conversation; all sockets in the conversation room get `message:updated` with their own thread fields, and affected recipients get `notification:changed` (`created` or `removed`, with `rootMessageId` for a mention in a thread reply) after commit. Editing does not create `reply` or `thread_reply` notifications and keeps an existing `reply` or `thread_reply` notification while the recipient is not mentioned; if the edit adds a `mention` for a recipient who already has `reply` or `thread_reply` for this message, the lower-priority notification is removed (`notification:changed` `removed`) and replaced by `mention` (priority `mention` > `reply` > `thread_reply`). Removing a `mention` on edit does not restore `reply` or `thread_reply`. The quoted target does not change. History, replies and `message:sync` return the updated message with the live quote.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`text\` is empty after trim, longer than 4000 characters, contains NUL, or mentions an unknown or inaccessible user (\`validation_failed\`, path \`text\`).`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${CROSS_ORIGIN_REFUSED} Or: the current user is not the author of the message (\`errorCode: message_not_author\`). A non-member gets 404, not 403.`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'No such conversation or the current user may not read it; or no such message in it. One answer for all.',
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The message is deleted, system or integration: only a live user message can be edited (`errorCode: message_not_editable`).',
  })
  editMessage(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
    @Body({ schema: EditMessageRequestSchema }) body: EditMessageRequest,
  ): Promise<Message> {
    return this.messages.edit(user.id, id, messageId, body.text);
  }

  @Delete('conversations/:id/messages/:messageId')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: MessageSchema,
    description:
      'The message is soft-deleted: the tombstone has `deletedAt` set, empty `text`, no `mentions` (`[]`), the same `seq` and the next `changeSeq`; it is never restored. Repeating the delete by the author returns the same tombstone without a new `changeSeq` and emits `message:updated` again with the same state. Saved copies lose `savedFrom`, task sources lose their message reference, mention rows and `mention`, `reply` and `thread_reply` notifications of this message are cleared, and recipients get `notification:changed` (`removed`) after commit; subscribers whose thread unread count dropped get `thread:state_updated`; all sockets in the conversation room get `message:updated` with their own thread fields. Other messages quoting this one stay and now load it as a tombstone (`replyTo` with empty `text` and `deletedAt`).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`messageId\` is not a positive decimal bigint.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${CROSS_ORIGIN_REFUSED} Or: the current user is not the author of the message (\`errorCode: message_not_author\`). A non-member gets 404, not 403.`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'No such conversation or the current user may not read it; or no such message in it. One answer for all.',
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The message is system or integration: only a user message can be deleted (`errorCode: message_not_deletable`). Deleting an already deleted message by its author is idempotent.',
  })
  deleteMessage(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
  ): Promise<Message> {
    return this.messages.remove(user.id, id, messageId);
  }

  @Put('conversations/:id/messages/:messageId/reactions')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: MessageSchema,
    description:
      'The current user’s reaction was added to a live user message (KAN-151, KAN-170). The message keeps `seq`, `text`, `editedAt` and `createdAt`; a new reaction takes the next `changeSeq` of the conversation. Repeating an existing reaction is idempotent: no new `changeSeq`, the current message is returned and `message:updated` is emitted again. `reactions` lists each emoji’s `userIds` ordered by reaction creation time then user id and is the same for every recipient; after commit `message:updated` is broadcast to the conversation room (thread fields remain per viewer when the root has subscribers).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`emoji\` is not one of the fixed palette values (\`validation_failed\`, path \`emoji\`).`,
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
    description:
      'No such conversation or the current user may not read it (including a closed channel the user is not in, or a foreign conversation); or no such message in it. One answer for all.',
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The message is system, integration or deleted: only a live user message can have reactions (`errorCode: message_not_reactable`).',
  })
  addMessageReaction(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
    @Body({ schema: MessageReactionRequestSchema })
    body: MessageReactionRequest,
  ): Promise<Message> {
    return this.messages.addReaction(user.id, id, messageId, body.emoji);
  }

  @Delete('conversations/:id/messages/:messageId/reactions')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: MessageSchema,
    description:
      'The current user’s own reaction was removed from a live user message (KAN-151, KAN-170). Only the caller’s row is matched, so another user’s reaction cannot be removed. A removed reaction takes the next `changeSeq` of the conversation and keeps `seq`, `text`, `editedAt` and `createdAt`. If the user has no such reaction, nothing changes: the same message is returned without a new `changeSeq` and `message:updated` is emitted again. `reactions` lists each emoji’s `userIds` ordered by reaction creation time then user id and is the same for every recipient; after commit `message:updated` is broadcast to the conversation room (thread fields remain per viewer when the root has subscribers).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`emoji\` is not one of the fixed palette values (\`validation_failed\`, path \`emoji\`).`,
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
    description:
      'No such conversation or the current user may not read it (including a closed channel the user is not in, or a foreign conversation); or no such message in it. One answer for all.',
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The message is system, integration or deleted: only a live user message can have reactions (`errorCode: message_not_reactable`).',
  })
  removeMessageReaction(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
    @Body({ schema: MessageReactionRequestSchema })
    body: MessageReactionRequest,
  ): Promise<Message> {
    return this.messages.removeReaction(user.id, id, messageId, body.emoji);
  }

  @Put('conversations/:id/messages/:messageId/pin')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: MessageSchema,
    description:
      'The current user pinned a live user or integration message (KAN-152). Any participant with access to the conversation may pin. A new pin takes the next `changeSeq` of the message in the same transaction as the conversation counter, returns the updated `Message`, and emits `message:pinned` to the conversation room after commit. Repeating an existing pin is idempotent: `pinnedBy`, `pinnedAt` and `changeSeq` stay, the current message is returned and `message:pinned` is emitted again.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`messageId\` is not a positive decimal bigint.`,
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
    description:
      'No such conversation or the current user may not read it (including a closed channel the user is not in, or a foreign conversation); or no such message in it. One answer for all.',
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The conversation is a self chat (`errorCode: pins_not_supported`); the message is system or deleted (`errorCode: message_not_pinnable`); or the conversation already has 100 pinned messages (`errorCode: message_pin_limit`). Repeating an existing pin is idempotent and does not check the limit.',
  })
  pinMessage(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
  ): Promise<Message> {
    return this.messages.pin(user.id, id, messageId);
  }

  @Delete('conversations/:id/messages/:messageId/pin')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: MessageSchema,
    description:
      'The current user removed the pin from a live user or integration message (KAN-152). Any participant with access to the conversation may unpin. A real removal takes the next `changeSeq` of the message in the same transaction as the conversation counter, returns the updated `Message`, and emits `message:unpinned` to the conversation room after commit. Removing an absent pin is idempotent: `changeSeq` stays, the current message is returned and `message:unpinned` is emitted again.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`messageId\` is not a positive decimal bigint.`,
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
    description:
      'No such conversation or the current user may not read it (including a closed channel the user is not in, or a foreign conversation); or no such message in it. One answer for all.',
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The conversation is a self chat (`errorCode: pins_not_supported`); or the message is system or deleted (`errorCode: message_not_pinnable`). Removing an absent pin from a live user or integration message is idempotent.',
  })
  unpinMessage(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
  ): Promise<Message> {
    return this.messages.unpin(user.id, id, messageId);
  }

  @Get('conversations/:id/messages/:messageId/replies')
  @ApiOkResponse({
    standardSchema: MessagePageSchema,
    description:
      'A page of the replies to a root user or integration message, oldest first: the latest replies, or those before `beforeSeq`. An empty thread answers an empty `messages` array.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`messageId\` is not a positive decimal bigint; \`beforeSeq\` is not a decimal number; or \`limit\` is not 1–100.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'No such conversation, or the current user is not in it or no longer a member of its workspace; or `messageId` is not a root user or integration message of that conversation (a missing message, a reply or a system message). One answer for all.',
  })
  findReplies(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
    @Query({ schema: MessageHistoryQuerySchema }) query: MessageHistoryQuery,
  ): Promise<MessagePage> {
    return this.messages.findReplies(user.id, id, messageId, query);
  }

  @Put('conversations/:id/messages/:messageId/thread/subscription')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: ThreadStateSchema,
    description:
      'The current user subscribed to the thread of a root user or integration message (KAN-158). Under the conversation row lock `lastReadSeq` starts at the conversation’s current `lastSeq`, so old replies are read and a concurrent reply is not lost. Repeating an existing subscription is idempotent and keeps `lastReadSeq`. Returns `ThreadState` and sends `thread:state_updated` to the user’s `user:<userId>` room after commit; other participants get nothing.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`messageId\` is not a positive decimal bigint.`,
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
    description:
      'No such conversation, or the current user may not read it; or `messageId` is not a root user or integration message of that conversation (a missing message, a reply or a system message). One answer for all.',
  })
  subscribeThread(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
  ): Promise<ThreadState> {
    return this.messages.subscribeThread(user.id, id, messageId);
  }

  @Delete('conversations/:id/messages/:messageId/thread/subscription')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: ThreadStateSchema,
    description:
      'The current user unsubscribed from the thread of a root user or integration message (KAN-158). The subscription row is deleted, so later replies create no `thread_reply` notifications for the user; already created notifications stay. Repeating is idempotent. Returns `ThreadState` with `subscribed: false`, `lastReadSeq: null`, `unreadCount: 0` and sends `thread:state_updated` to the user’s `user:<userId>` room after commit.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`messageId\` is not a positive decimal bigint.`,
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
    description:
      'No such conversation, or the current user may not read it; or `messageId` is not a root user or integration message of that conversation. One answer for all.',
  })
  unsubscribeThread(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
  ): Promise<ThreadState> {
    return this.messages.unsubscribeThread(user.id, id, messageId);
  }

  @Patch('conversations/:id/messages/:messageId/thread/read')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: ThreadStateSchema,
    description:
      'Marks a subscribed thread read up to `lastReadSeq` (KAN-158). The value is clamped to the conversation’s current `lastSeq` and never decreases the stored mark; repeating the same or a smaller value is idempotent. Without a subscription nothing is written and `subscribed: false`, `lastReadSeq: null`, `unreadCount: 0` are returned. Returns `ThreadState` and sends `thread:state_updated` to the user’s `user:<userId>` room after commit.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`lastReadSeq\` is not a decimal bigint string.`,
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
    description:
      'No such conversation, or the current user may not read it; or `messageId` is not a root user or integration message of that conversation. One answer for all.',
  })
  markThreadRead(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: ConversationIdSchema }) id: string,
    @Param('messageId', { schema: MessageIdSchema }) messageId: string,
    @Body({ schema: MarkThreadReadRequestSchema })
    body: MarkThreadReadRequest,
  ): Promise<ThreadState> {
    return this.messages.markThreadRead(
      user.id,
      id,
      messageId,
      body.lastReadSeq,
    );
  }
}
