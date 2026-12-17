import { Module } from '@nestjs/common';
import { RealtimeRoomsModule } from '../realtime/realtime-rooms.js';
import { ChannelsController } from './channels.controller.js';
import { ChannelsService } from './channels.service.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';
import { MessagesService } from './messages.service.js';

/**
 * Conversations and their messages (KAN-96: direct messages, ADR-0019).
 * WorkspacesModule uses ConversationsService when a member leaves;
 * RealtimeModule uses both services for the socket events.
 */
@Module({
  imports: [RealtimeRoomsModule],
  controllers: [ConversationsController, ChannelsController],
  providers: [ConversationsService, ChannelsService, MessagesService],
  exports: [ConversationsService, ChannelsService, MessagesService],
})
export class ConversationsModule {}
