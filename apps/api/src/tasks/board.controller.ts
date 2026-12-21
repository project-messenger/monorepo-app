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
  Put,
  Query,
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
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import { WorkspaceIdSchema } from '../workspaces/workspaces.schema.js';
import { PROJECT_NOT_FOUND } from '../projects/api-descriptions.js';
import { ProjectIdSchema } from '../projects/projects.schema.js';
import { BoardService } from './board.service.js';
import {
  BoardColumnIdSchema,
  BoardColumnSchema,
  BoardColumnWithTasksSchema,
  BoardQuerySchema,
  CreateBoardColumnRequestSchema,
  ReorderBoardColumnsRequestSchema,
  UpdateBoardColumnRequestSchema,
  type BoardColumn,
  type BoardColumnWithTasks,
  type BoardQuery,
  type CreateBoardColumnRequest,
  type ReorderBoardColumnsRequest,
  type UpdateBoardColumnRequest,
} from './tasks.schema.js';

const NOT_PROJECT_ADMIN =
  'The current user is a Developer, not a Project Admin of this project. A workspace Owner or Admin who has not joined the project gets 404.';
const COLUMN_NOT_FOUND = `${PROJECT_NOT_FOUND} Also: no such board column in this project.`;

// Board and columns (KAN-121). Every project member sees the board; only a
// Project Admin manages columns.
@Controller('workspaces/:id/projects/:projectId/board')
export class BoardController {
  constructor(private readonly board: BoardService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(BoardColumnWithTasksSchema),
    description:
      'All columns of the project in `(position, id)` order, including empty ones, with their active cards ordered by `(position, id)`. Filters (`assigneeId` as a UUID or `none`, `priority`, `dueFrom`, `dueTo`) are combined with AND, never hide columns and never include archived tasks. Only project members see the board.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} ${BAD_REQUEST} An invalid filter value answers \`ValidationErrorResponse\`.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  findBoard(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Query({ schema: BoardQuerySchema }) query: BoardQuery,
  ): Promise<BoardColumnWithTasks[]> {
    return this.board.findBoard(user.id, id, projectId, query);
  }

  @Post('columns')
  @ApiCreatedResponse({
    standardSchema: BoardColumnSchema,
    description:
      'The column is appended to the board. Only a Project Admin. Names are 1–100 characters after trim and unique in the project case-insensitively.',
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
    description: `${NOT_PROJECT_ADMIN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'Another column of the project has this name in any case: `errorCode: column_name_taken`.',
  })
  createColumn(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Body({ schema: CreateBoardColumnRequestSchema })
    body: CreateBoardColumnRequest,
  ): Promise<BoardColumn> {
    return this.board.createColumn(user.id, id, projectId, body);
  }

  @Put('columns/order')
  @ApiOkResponse({
    standardSchema: z.array(BoardColumnSchema),
    description:
      'All columns of the project in the new order. `columnIds` must list every column of the project exactly once. Only a Project Admin.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} ${BAD_REQUEST} Also: \`columnIds\` does not list every column of the project exactly once.`,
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
    description: PROJECT_NOT_FOUND,
  })
  reorderColumns(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Body({ schema: ReorderBoardColumnsRequestSchema })
    body: ReorderBoardColumnsRequest,
  ): Promise<BoardColumn[]> {
    return this.board.reorderColumns(user.id, id, projectId, body);
  }

  @Patch('columns/:columnId')
  @ApiOkResponse({
    standardSchema: BoardColumnSchema,
    description:
      'The column is renamed. Names are 1–100 characters after trim and unique in the project case-insensitively. Only a Project Admin. The same name is a no-op.',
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
    description: `${NOT_PROJECT_ADMIN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: COLUMN_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'Another column of the project has this name in any case: `errorCode: column_name_taken`.',
  })
  updateColumn(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('columnId', { schema: BoardColumnIdSchema }) columnId: string,
    @Body({ schema: UpdateBoardColumnRequestSchema })
    body: UpdateBoardColumnRequest,
  ): Promise<BoardColumn> {
    return this.board.updateColumn(user.id, id, projectId, columnId, body);
  }

  @Delete('columns/:columnId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'An empty column is deleted. Only a Project Admin. A column with active or archived tasks answers 409 `column_not_empty`; the last column answers 409 `last_column` first.',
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
    description: COLUMN_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The column has tasks (active or archived): `errorCode: column_not_empty`. Or it is the last column of the project: `errorCode: last_column` (checked first).',
  })
  removeColumn(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('columnId', { schema: BoardColumnIdSchema }) columnId: string,
  ): Promise<void> {
    return this.board.removeColumn(user.id, id, projectId, columnId);
  }
}
