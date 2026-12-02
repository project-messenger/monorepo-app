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
import {
  CreateWorkspaceRequestSchema,
  WorkspaceIdSchema,
  WorkspaceSchema,
  UpdateWorkspaceRequestSchema,
  type CreateWorkspaceRequest,
  type UpdateWorkspaceRequest,
  type Workspace,
} from './workspaces.schema.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  NOT_FOUND,
  UNAUTHORIZED,
} from './api-descriptions.js';
import { WorkspacesService } from './workspaces.service.js';

// Contract — KAN-73, implementation — KAN-75: the logic is in
// WorkspacesService. All endpoints need a session (ADR-0013). Who may do what —
// docs/permissions.md. Members, roles, ownership transfer are in
// members.controller.ts, invitations in workspace-invitations.controller.ts and
// invitations.controller.ts (contract KAN-74, implementation KAN-79).
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Post()
  @ApiCreatedResponse({
    standardSchema: WorkspaceSchema,
    description:
      'The workspace is created; the current user is its Owner (`role: owner`).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_REQUEST,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  create(
    @CurrentUser() user: PublicUser,
    @Body({ schema: CreateWorkspaceRequestSchema })
    body: CreateWorkspaceRequest,
  ): Promise<Workspace> {
    return this.workspaces.create(user.id, body.name);
  }

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(WorkspaceSchema),
    description:
      'The workspaces the current user is a member of, each with their role. Empty when there are none.',
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  findMine(@CurrentUser() user: PublicUser): Promise<Workspace[]> {
    return this.workspaces.findMine(user.id);
  }

  @Get(':id')
  @ApiOkResponse({
    standardSchema: WorkspaceSchema,
    description: 'The workspace with the current user’s role in it.',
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
  findOne(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
  ): Promise<Workspace> {
    return this.workspaces.findOne(user.id, id);
  }

  @Patch(':id')
  @ApiOkResponse({
    standardSchema: WorkspaceSchema,
    description: 'The workspace is renamed.',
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
    description: `The current user is a Member: only Owner and Admin may rename. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: NOT_FOUND,
  })
  update(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Body({ schema: UpdateWorkspaceRequestSchema })
    body: UpdateWorkspaceRequest,
  ): Promise<Workspace> {
    return this.workspaces.rename(user.id, id, body.name);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The workspace is deleted for good, with its members and invitations (later also its projects and chats). It cannot be undone.',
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
    description: `The current user is not the Owner: only the Owner may delete. Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: NOT_FOUND,
  })
  remove(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
  ): Promise<void> {
    return this.workspaces.remove(user.id, id);
  }
}
