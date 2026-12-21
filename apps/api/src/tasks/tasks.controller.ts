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
import { TasksService } from './tasks.service.js';
import {
  ChecklistItemIdSchema,
  CreateChecklistItemRequestSchema,
  CreateTaskRequestSchema,
  MoveTaskRequestSchema,
  TaskCardSchema,
  TaskChecklistItemSchema,
  TaskHistoryEntrySchema,
  TaskIdSchema,
  TaskListQuerySchema,
  TaskMoveResultSchema,
  TaskSchema,
  TaskStatusSchema,
  UpdateChecklistItemRequestSchema,
  UpdateTaskRequestSchema,
  type CreateChecklistItemRequest,
  type CreateTaskRequest,
  type MoveTaskRequest,
  type Task,
  type TaskCard,
  type TaskChecklistItem,
  type TaskHistoryEntry,
  type TaskListQuery,
  type TaskMoveResult,
  type TaskStatus,
  type UpdateChecklistItemRequest,
  type UpdateTaskRequest,
} from './tasks.schema.js';

const TASK_NOT_FOUND = `${PROJECT_NOT_FOUND} Also: no such task in this project.`;
const TASK_BAD_REFERENCE = `${BAD_REQUEST} Also: \`statusId\` is not a status of this project, or \`assigneeId\` is not a member of this project, or a task source message is not accessible: the latter answers 404.`;
const TASK_UPDATE_BAD_REFERENCE = `${BAD_REQUEST} Also: \`statusId\` is not a status of this project, or \`assigneeId\` is not a member of this project. Or: no field is given.`;
const NOT_PROJECT_ADMIN =
  'The current user is not a Project Admin of this project (a Developer). A workspace Owner or Admin who has not joined the project gets 404.';
const TASK_ARCHIVED =
  'The task is archived: restore it before changing the task or its checklist (`errorCode: task_archived`).';
const TASK_MOVE_BAD_REFERENCE = `${BAD_REQUEST} Also: \`statusId\` is not a status of this project, or \`beforeTaskId\` is not an active task of the target column of this project or is the moved task itself.`;

// Contract KAN-122 (TasksService). Tasks are visible and editable only to
// project members: a workspace Owner or Admin outside the project gets 404.
@Controller('workspaces/:id/projects/:projectId/tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: z.array(TaskCardSchema),
    description:
      'Short task cards of the project, ordered by status position, task position and id. Active tasks only by default; pass `archived=true` for archived tasks. Filters are combined with AND. Only project members see tasks.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} ${BAD_REQUEST} An invalid query value (uuid, priority or date) answers \`ValidationErrorResponse\`.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  findAll(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Query({ schema: TaskListQuerySchema }) query: TaskListQuery,
  ): Promise<TaskCard[]> {
    return this.tasks.findAll(user.id, id, projectId, query);
  }

  @Post()
  @ApiCreatedResponse({
    standardSchema: TaskSchema,
    description:
      'The task is created with the next number in the project. Without `statusId` it goes to the first status (`GET /api/workspaces/{id}/projects/{projectId}/tasks/statuses` lists every status of the project, including empty ones); without `assigneeId` it has none. `source` is a message of a channel of this project the current user may read; otherwise 404. Optional `checklist` items keep their order.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} ${TASK_BAD_REFERENCE}`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${PROJECT_NOT_FOUND} Also: the source message, its conversation is not a channel of this project, or the current user may not read it. One 404 for all source failures.`,
  })
  create(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Body({ schema: CreateTaskRequestSchema }) body: CreateTaskRequest,
  ): Promise<Task> {
    return this.tasks.create(user.id, id, projectId, body);
  }

  @Get('statuses')
  @ApiOkResponse({
    standardSchema: z.array(TaskStatusSchema),
    description:
      'All statuses of the project in board order `(position, id)`, including statuses without tasks. Only project members see them. Read-only: status management is a separate task (KAN-121).',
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
  findStatuses(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
  ): Promise<TaskStatus[]> {
    return this.tasks.findStatuses(user.id, id, projectId);
  }

  @Get(':taskId')
  @ApiOkResponse({
    standardSchema: TaskSchema,
    description:
      'The full task with its description, source and checklist. Only project members see it; access to the source channel is not required for the task itself.',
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
    description: TASK_NOT_FOUND,
  })
  findOne(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
  ): Promise<Task> {
    return this.tasks.findOne(user.id, id, projectId, taskId);
  }

  @Patch(':taskId')
  @ApiOkResponse({
    standardSchema: TaskSchema,
    description:
      'The given fields are changed. Only fields whose value really changes get a task history entry; changing the status moves the task to the end of the target status. `assigneeId: null`, `dueDate: null` and `blockedReason: null` clear the field. Blocking is available to every project member (Project Admin and Developer). An archived task answers 409 `task_archived` until restored.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} ${TASK_UPDATE_BAD_REFERENCE}`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_ARCHIVED,
  })
  update(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
    @Body({ schema: UpdateTaskRequestSchema }) body: UpdateTaskRequest,
  ): Promise<Task> {
    return this.tasks.update(user.id, id, projectId, taskId, body);
  }

  @Patch(':taskId/move')
  @ApiOkResponse({
    standardSchema: TaskMoveResultSchema,
    description:
      'The active task is moved before `beforeTaskId` in the target column, or to its end when `beforeTaskId` is `null`. Moving to the current position is a no-op without history or event. Moving to another column writes a `status` history entry. When the target column had no gap and was rebalanced, `positions` lists all its active cards; otherwise `positions` is empty. Available to every project member.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} ${TASK_MOVE_BAD_REFERENCE}`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_ARCHIVED,
  })
  move(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
    @Body({ schema: MoveTaskRequestSchema }) body: MoveTaskRequest,
  ): Promise<TaskMoveResult> {
    return this.tasks.move(user.id, id, projectId, taskId, body);
  }

  @Post(':taskId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: TaskSchema,
    description:
      'The task is archived: hidden from active lists (`GET /tasks` without `archived=true`), keeping its status, position, checklist, history and source. Only a Project Admin. Archiving an archived task is a no-op without a history entry.',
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
    description: TASK_NOT_FOUND,
  })
  archive(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
  ): Promise<Task> {
    return this.tasks.archive(user.id, id, projectId, taskId);
  }

  @Post(':taskId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: TaskSchema,
    description:
      'The archived task is restored to active lists at the end of its current column (`COALESCE(MAX(position), 0) + 1024` under the project row lock), keeping its status, checklist, history and source. Only a Project Admin. Restoring an active task is a no-op without a history entry.',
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
    description: TASK_NOT_FOUND,
  })
  restore(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
  ): Promise<Task> {
    return this.tasks.restore(user.id, id, projectId, taskId);
  }

  @Delete(':taskId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The task is permanently deleted with its checklist and history. Only a Project Admin. Irreversible; the task number is not reused while the key stays the same.',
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
    description: TASK_NOT_FOUND,
  })
  remove(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
  ): Promise<void> {
    return this.tasks.remove(user.id, id, projectId, taskId);
  }

  @Get(':taskId/history')
  @ApiOkResponse({
    standardSchema: z.array(TaskHistoryEntrySchema),
    description:
      'The task history, oldest first by (createdAt, id). `createdAt` is taken at insertion after the task lock, not at transaction start. Automated changes (assignee removal on leaving a project or workspace) have `author: null`; labels are kept as they were at the time of the change.',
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
    description: TASK_NOT_FOUND,
  })
  findHistory(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
  ): Promise<TaskHistoryEntry[]> {
    return this.tasks.findHistory(user.id, id, projectId, taskId);
  }

  @Post(':taskId/checklist')
  @ApiCreatedResponse({
    standardSchema: TaskChecklistItemSchema,
    description:
      'A checklist item is appended to the task (position step 1024). It is not recorded in task history.',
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
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_ARCHIVED,
  })
  addChecklistItem(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
    @Body({ schema: CreateChecklistItemRequestSchema })
    body: CreateChecklistItemRequest,
  ): Promise<TaskChecklistItem> {
    return this.tasks.addChecklistItem(user.id, id, projectId, taskId, body);
  }

  @Patch(':taskId/checklist/:itemId')
  @ApiOkResponse({
    standardSchema: TaskChecklistItemSchema,
    description: 'The text and/or done flag of a checklist item is changed.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also no field is given.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${TASK_NOT_FOUND} Also: the item is not in this task.`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_ARCHIVED,
  })
  updateChecklistItem(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
    @Param('itemId', { schema: ChecklistItemIdSchema }) itemId: string,
    @Body({ schema: UpdateChecklistItemRequestSchema })
    body: UpdateChecklistItemRequest,
  ): Promise<TaskChecklistItem> {
    return this.tasks.updateChecklistItem(
      user.id,
      id,
      projectId,
      taskId,
      itemId,
      body,
    );
  }

  @Delete(':taskId/checklist/:itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'The checklist item is deleted.' })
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
    description: CROSS_ORIGIN_REFUSED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${TASK_NOT_FOUND} Also: the item is not in this task.`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_ARCHIVED,
  })
  removeChecklistItem(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
    @Param('itemId', { schema: ChecklistItemIdSchema }) itemId: string,
  ): Promise<void> {
    return this.tasks.removeChecklistItem(
      user.id,
      id,
      projectId,
      taskId,
      itemId,
    );
  }
}
