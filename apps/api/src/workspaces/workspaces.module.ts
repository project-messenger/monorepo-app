import { Module } from '@nestjs/common';
import { InvitationsController } from './invitations.controller.js';
import { MembersController } from './members.controller.js';
import { WorkspaceInvitationsController } from './workspace-invitations.controller.js';
import { WorkspacesController } from './workspaces.controller.js';

@Module({
  controllers: [
    WorkspacesController,
    MembersController,
    WorkspaceInvitationsController,
    InvitationsController,
  ],
})
export class WorkspacesModule {}
