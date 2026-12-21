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
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  NOT_FOUND,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import type { PublicUser } from '../users/users.service.js';
import { WorkspaceIdSchema } from '../workspaces/workspaces.schema.js';
import { PROJECT_NOT_FOUND } from './api-descriptions.js';
import {
  CreateProjectRequestSchema,
  ProjectIdSchema,
  ProjectSchema,
  UpdateProjectRequestSchema,
  type CreateProjectRequest,
  type Project,
  type UpdateProjectRequest,
} from './projects.schema.js';
import { ProjectsService } from './projects.service.js';

// Contract KAN-71, implementation KAN-93 (ProjectsService). All endpoints need
// a session (ADR-0013). Who may do what — docs/permissions.md, "Проекты:
// создание, видимость, удаление".
@Controller('workspaces/:id/projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(ProjectSchema),
    description:
      'The projects the current user sees in this workspace. Owner and Admin see all of them (`role: null` where they are not a member); a Member sees only the projects they are in.',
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
  findAll(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
  ): Promise<Project[]> {
    return this.projects.findAll(user.id, id);
  }

  @Post()
  @ApiCreatedResponse({
    standardSchema: ProjectSchema,
    description:
      'The project is created; the current user is its Project Admin (`role: project_admin`), the users from `members` are added with their roles, all in one transaction.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: a user is listed in \`members\` twice, or the current user is in \`members\` (the creator is always Project Admin; this one is checked by the service and comes as \`ErrorResponse\` without \`errorCode\`: a frontend error, the form never offers the creator).`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `The current user is a Member: only the Owner and Admins create projects. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${NOT_FOUND} Also: a user from \`members\` is not a member of this workspace. Nothing is created then.`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The key is already used by another project of this workspace: `errorCode: project_key_taken`.',
  })
  create(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Body({ schema: CreateProjectRequestSchema }) body: CreateProjectRequest,
  ): Promise<Project> {
    return this.projects.create(user.id, id, body);
  }

  @Get(':projectId')
  @ApiOkResponse({
    standardSchema: ProjectSchema,
    description:
      'The project card. Owner and Admin may open any project of the workspace, also one they are not in (`role: null`).',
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
    description: PROJECT_NOT_FOUND,
  })
  findOne(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
  ): Promise<Project> {
    return this.projects.findOne(user.id, id, projectId);
  }

  @Patch(':projectId')
  @ApiOkResponse({
    standardSchema: ProjectSchema,
    description:
      'The given fields are changed: `key`, `name` and/or `description`. `description: ""` clears the description. The key may change only while the project has no active or archived tasks; a new key starts task numbering from 1.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: none of \`key\`, \`name\` or \`description\` is given.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `The current user is not a Project Admin of this project: a Developer, or a workspace Owner or Admin who has not joined it. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The key is already used by another project of this workspace: `errorCode: project_key_taken`. Or the project still has active or archived tasks, so its key cannot change: `errorCode: project_key_locked`.',
  })
  update(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Body({ schema: UpdateProjectRequestSchema }) body: UpdateProjectRequest,
  ): Promise<Project> {
    return this.projects.update(user.id, id, projectId, body);
  }

  @Delete(':projectId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The project is deleted with its members and, later, all its content. Irreversible.',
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
    description: `The current user is a workspace Member: only the workspace Owner and Admins delete projects, also ones they are not in. A Project Admin who is a workspace Member cannot. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  remove(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
  ): Promise<void> {
    return this.projects.remove(user.id, id, projectId);
  }
}
