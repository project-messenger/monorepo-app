import { Module } from '@nestjs/common';
import { ProjectMembersController } from './project-members.controller.js';
import { ProjectsController } from './projects.controller.js';

// Projects of a workspace and their members. KAN-71: the contract only.
@Module({
  controllers: [ProjectsController, ProjectMembersController],
})
export class ProjectsModule {}
