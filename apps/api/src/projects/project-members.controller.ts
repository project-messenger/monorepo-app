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
import type { PublicUser } from '../users/users.service.js';
import { UserIdSchema } from '../workspaces/members.schema.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import { WorkspaceIdSchema } from '../workspaces/workspaces.schema.js';
import { PROJECT_NOT_FOUND } from './api-descriptions.js';
import { ProjectMembersService } from './project-members.service.js';
import {
  AddProjectMemberRequestSchema,
  ProjectIdSchema,
  ProjectMemberSchema,
  UpdateProjectMemberRoleRequestSchema,
  type AddProjectMemberRequest,
  type ProjectMember,
  type UpdateProjectMemberRoleRequest,
} from './projects.schema.js';

const NOT_PROJECT_ADMIN =
  'The current user is not a Project Admin of this project: a Developer, or a workspace Owner or Admin who has not joined it.';

const MEMBER_NOT_FOUND = `${PROJECT_NOT_FOUND} Also: the user in the path is not a member of this project.`;

// Contract KAN-71, implementation KAN-93 (ProjectMembersService). Who may do
// what — docs/permissions.md, sections 2 and 3.
@Controller('workspaces/:id/projects/:projectId/members')
export class ProjectMembersController {
  constructor(private readonly members: ProjectMembersService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(ProjectMemberSchema),
    description:
      'All members of the project with their roles. Every project member may see the list.',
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
    description:
      'A workspace Owner or Admin who has not joined the project: they see its card, but not its members.',
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  findAll(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
  ): Promise<ProjectMember[]> {
    return this.members.findAll(user.id, id, projectId);
  }

  @Post()
  @ApiCreatedResponse({
    standardSchema: ProjectMemberSchema,
    description:
      'The user is a member of the project now. A Project Admin adds any workspace member with any role; a workspace Owner or Admin adds themselves (`userId` is their own id) with any role, also to a project they are not in.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID}`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_PROJECT_ADMIN} A workspace Owner or Admin may add only themselves then. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${PROJECT_NOT_FOUND} Also: \`userId\` is not a member of this workspace.`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The user is in the project already: `errorCode: already_project_member`. To change their role, use `PATCH …/members/{userId}`.',
  })
  add(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Body({ schema: AddProjectMemberRequestSchema })
    body: AddProjectMemberRequest,
  ): Promise<ProjectMember> {
    return this.members.add(user.id, id, projectId, body.userId, body.role);
  }

  @Patch(':userId')
  @ApiOkResponse({
    standardSchema: ProjectMemberSchema,
    description:
      'The member’s project role is changed. A Project Admin changes anyone’s role, their own included; a workspace Owner or Admin who is in the project changes their own role to any. The project may be left without a Project Admin: a workspace Owner or Admin restores one.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID}`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_PROJECT_ADMIN} A workspace Owner or Admin in the project may change only their own role then. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: MEMBER_NOT_FOUND,
  })
  updateRole(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('userId', { schema: UserIdSchema }) userId: string,
    @Body({ schema: UpdateProjectMemberRoleRequestSchema })
    body: UpdateProjectMemberRoleRequest,
  ): Promise<ProjectMember> {
    return this.members.updateRole(user.id, id, projectId, userId, body.role);
  }

  @Delete(':userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The member is removed from the project; they stay in the workspace. Only a Project Admin removes members, any of them, themselves included. The project may be left without a Project Admin: a workspace Owner or Admin restores one.',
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
    description: `${NOT_PROJECT_ADMIN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: MEMBER_NOT_FOUND,
  })
  remove(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('userId', { schema: UserIdSchema }) userId: string,
  ): Promise<void> {
    return this.members.remove(user.id, id, projectId, userId);
  }
}
