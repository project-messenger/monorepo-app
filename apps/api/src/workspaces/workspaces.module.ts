import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { MailModule } from '../mail/mail.module.js';
import { ProjectRoomsModule } from '../realtime/project-rooms.module.js';
import { RealtimeRoomsModule } from '../realtime/realtime-rooms.js';
import { UsersModule } from '../users/users.module.js';
import { InvitationsService } from './invitations.service.js';
import { InvitationsController } from './invitations.controller.js';
import { MembersController } from './members.controller.js';
import { MembersService } from './members.service.js';
import { WorkspaceInvitationsController } from './workspace-invitations.controller.js';
import { WorkspacesController } from './workspaces.controller.js';
import { WorkspacesService } from './workspaces.service.js';

@Module({
  imports: [
    ConversationsModule,
    MailModule,
    UsersModule,
    ProjectRoomsModule,
    RealtimeRoomsModule,
  ],
  controllers: [
    WorkspacesController,
    MembersController,
    WorkspaceInvitationsController,
    InvitationsController,
  ],
  providers: [WorkspacesService, MembersService, InvitationsService],
})
export class WorkspacesModule {}
