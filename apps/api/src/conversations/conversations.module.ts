import { Module } from '@nestjs/common';
import { RealtimeRoomsModule } from '../realtime/realtime-rooms.js';
import { ChannelsController } from './channels.controller.js';
import { ChannelsService } from './channels.service.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';
import { GroupsController } from './groups.controller.js';
import { GroupsService } from './groups.service.js';
import { MessagesService } from './messages.service.js';

/**
 * Conversations and their messages (KAN-96 direct messages, KAN-106 project
 * channels, KAN-107 groups; ADR-0019, ADR-0025). WorkspacesModule uses
 * ConversationsService, ChannelsService and GroupsService when a member
 * leaves; RealtimeModule uses the services for the socket events.
 */
@Module({
  imports: [RealtimeRoomsModule],
  controllers: [ConversationsController, ChannelsController, GroupsController],
  providers: [
    ConversationsService,
    ChannelsService,
    GroupsService,
    MessagesService,
  ],
  exports: [
    ConversationsService,
    ChannelsService,
    GroupsService,
    MessagesService,
  ],
})
export class ConversationsModule {}
