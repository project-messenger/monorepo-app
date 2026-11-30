import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotImplementedException,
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
import { z } from 'zod';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import {
  CreateWorkspaceRequestSchema,
  WorkspaceIdSchema,
  WorkspaceSchema,
  UpdateWorkspaceRequestSchema,
  type CreateWorkspaceRequest,
  type UpdateWorkspaceRequest,
  type Workspace,
} from './workspaces.schema.js';

// The same texts as in src/auth/auth.controller.ts, see the comments there.
const CROSS_ORIGIN_REFUSED =
  'The request came from an untrusted origin (not CORS_ORIGIN). Not a user error: the frontend address is misconfigured, or it is a CSRF attempt.';
const BAD_REQUEST =
  'Invalid fields: `ValidationErrorResponse` with `errorCode: validation_failed` and `errors`. A body that is not valid JSON: `ErrorResponse` without `errorCode`.';
const BAD_ID =
  'The id is not a UUID: `ValidationErrorResponse` with `errorCode: validation_failed`.';
const NOT_FOUND =
  'No such workspace, or the current user is not a member. One answer for both, so it does not reveal which workspaces exist.';
const UNAUTHORIZED =
  'No session cookie: `errorCode: missing_credentials`. The session has expired or was ended: no `errorCode`.';

// KAN-73: only the contract, like src/auth/ in KAN-51. Every endpoint validates
// its input and answers 501 until the implementation lands. All of them need a
// session (ADR-0013). Who may do what — docs/permissions.md. Members, roles,
// ownership transfer and invitations are KAN-74.
@Controller('workspaces')
export class WorkspacesController {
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
    @Body({ schema: CreateWorkspaceRequestSchema })
    _body: CreateWorkspaceRequest,
  ): Workspace {
    throw new NotImplementedException();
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
  findMine(): Workspace[] {
    throw new NotImplementedException();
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
  findOne(@Param('id', { schema: WorkspaceIdSchema }) _id: string): Workspace {
    throw new NotImplementedException();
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
    @Param('id', { schema: WorkspaceIdSchema }) _id: string,
    @Body({ schema: UpdateWorkspaceRequestSchema })
    _body: UpdateWorkspaceRequest,
  ): Workspace {
    throw new NotImplementedException();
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
  remove(@Param('id', { schema: WorkspaceIdSchema }) _id: string): void {
    throw new NotImplementedException();
  }
}
