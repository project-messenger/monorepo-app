import {
  Controller,
  Get,
  NotImplementedException,
  Patch,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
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
  @Get()
  @ApiOkResponse({
    standardSchema: z.array(NotificationSchema),
    description: 'The current user’s notifications, newest first.',
  })
  findMine(): Promise<Notification[]> {
    throw new NotImplementedException();
  }

  @Patch(':id/read')
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOkResponse({
    standardSchema: NotificationReadSchema,
    description:
      'Marks the notification as read and returns its first read time.',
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
  markRead(): Promise<NotificationRead> {
    throw new NotImplementedException();
  }
}
