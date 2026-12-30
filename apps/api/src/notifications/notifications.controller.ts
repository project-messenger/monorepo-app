import { Controller, Get, Param, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '@nestjs/authentication';
import { idSchema } from '../common/id.schema.js';
import type { PublicUser } from '../users/users.service.js';
import { NotificationsService } from './notifications.service.js';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import {
  BAD_ID,
  CROSS_ORIGIN_REFUSED,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import {
  NotificationReadSchema,
  NotificationSchema,
  type Notification,
  type NotificationRead,
} from './notifications.schema.js';

@Controller('notifications')
@ApiUnauthorizedResponse({
  standardSchema: ErrorResponseSchema,
  description: UNAUTHORIZED,
})
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}
  @Get()
  @ApiOkResponse({
    standardSchema: z.array(NotificationSchema),
    description:
      'The current user’s notifications, newest first: workspace invitations, mentions, replies to the user’s messages and replies in subscribed threads. A `mention` or `reply` carries `conversationId`, `messageId`, `rootMessageId` (the thread root, `null` for a main-feed message) and the author `{ id, name }`; a `thread_reply` carries the same with a non-null `rootMessageId` of the thread, and its `author` is `null` for a GitHub integration reply. Notifications grant no access: they are listed only while the user may still read that conversation (losing access to a closed channel or workspace hides it).',
  })
  findMine(@CurrentUser() user: PublicUser): Promise<Notification[]> {
    return this.notifications.findMine(user.id);
  }

  @Patch(':id/read')
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({
    standardSchema: NotificationReadSchema,
    description:
      'Marks an owned invitation, mention, reply or thread_reply notification as read and returns its first read time; all the recipient’s connections get `notification:changed` (`kind: read`) with the notification type and navigation ids (including `rootMessageId`).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_ID,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: 'No notification with this id for the current user.',
  })
  markRead(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<NotificationRead> {
    return this.notifications.markRead(user.id, id);
  }
}
