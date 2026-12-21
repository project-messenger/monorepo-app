import {
  TaskCardSchema,
  TaskPrioritySchema,
  TaskSourceSchema,
  TaskUserSchema,
} from '@app/shared';
import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';
import { userTextSchema } from '../common/user-text.schema.js';

export {
  BoardColumnSchema,
  TaskCardSchema,
  TaskMoveResultSchema,
  TaskPositionSchema,
  TaskPrioritySchema,
  TaskSourceSchema,
  TaskStatusSchema,
  TaskUserSchema,
} from '@app/shared';
export type {
  BoardColumn,
  TaskCard,
  TaskMoveResult,
  TaskPosition,
  TaskPriority,
  TaskSource,
  TaskStatus,
  TaskUser,
} from '@app/shared';

/** The fields that task history records. */
export const TaskHistoryFieldSchema = z
  .enum([
    'title',
    'description',
    'status',
    'priority',
    'dueDate',
    'assignee',
    'blocked',
    'archived',
  ])
  .meta({ id: 'TaskHistoryField' });
export type TaskHistoryField = z.infer<typeof TaskHistoryFieldSchema>;

/** A status of task history: a scalar old/new value. */
const HistoryReferenceSchema = z.object({
  id: z.uuid(),
  label: z.string(),
});

/**
 * A value in a task history entry: a scalar string for title, description,
 * priority, dueDate and blocked; an id with the label at the time of the
 * change for status and assignee; `null` when the field was absent.
 */
export const HistoryValueSchema = z
  .union([z.string(), HistoryReferenceSchema, z.boolean(), z.null()])
  .meta({ id: 'HistoryValue' });
export type HistoryValue = z.infer<typeof HistoryValueSchema>;

/**
 * A calendar date accepted by PostgreSQL: `YYYY-MM-DD`, years 0001–9999.
 * Zod's ISO date also lets year `0000` pass, while PostgreSQL `date` rejects
 * it, so this shared input schema refuses it before the value reaches a query.
 */
const TaskDateSchema = z.iso
  .date()
  .refine((value) => !value.startsWith('0000-'), {
    message: 'The year must be between 0001 and 9999',
  });

/**
 * A task's source message id: `bigint` does not fit a JSON number, so it is a
 * decimal string. The refinement caps it at PostgreSQL's bigint maximum;
 * `.describe` makes that bound visible in OpenAPI, because a refinement has no
 * JSON Schema keyword.
 */
const MAX_BIGINT = BigInt('9223372036854775807');
const MessageIdSchema = z
  .string()
  .max(19)
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine(
    (value) =>
      !/^[0-9]+$/.test(value) ||
      value.length > 19 ||
      BigInt(value) <= MAX_BIGINT,
    { message: 'Too large' },
  )
  .describe(
    'A positive message id as a decimal string, at most 9223372036854775807 (bigint max)',
  );

/** A checklist item as the API returns it. */
export const TaskChecklistItemSchema = z
  .object({
    id: z.uuid(),
    text: z.string(),
    isDone: z.boolean(),
    position: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'TaskChecklistItem' });
export type TaskChecklistItem = z.infer<typeof TaskChecklistItemSchema>;

/** The full task returned by GET, POST and PATCH. */
export const TaskSchema = TaskCardSchema.extend({
  description: z.string(),
  checklist: z.array(TaskChecklistItemSchema),
}).meta({ id: 'Task' });
export type Task = z.infer<typeof TaskSchema>;

/** A board column with the active cards matching the board filters (KAN-121). */
export const BoardColumnWithTasksSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    position: z.string(),
    tasks: z.array(TaskCardSchema),
  })
  .meta({ id: 'BoardColumnWithTasks' });
export type BoardColumnWithTasks = z.infer<typeof BoardColumnWithTasksSchema>;

/** One change in a task's history. */
export const TaskHistoryEntrySchema = z
  .object({
    id: z.uuid(),
    author: TaskUserSchema.nullable(),
    field: TaskHistoryFieldSchema,
    oldValue: HistoryValueSchema,
    newValue: HistoryValueSchema,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'TaskHistoryEntry' });
export type TaskHistoryEntry = z.infer<typeof TaskHistoryEntrySchema>;

const TaskTitleSchema = userTextSchema({ min: 1, max: 200 });
const TaskDescriptionSchema = userTextSchema({ min: 0, max: 10000 });
const ChecklistTextSchema = userTextSchema({ min: 1, max: 200 });
const BlockedReasonSchema = userTextSchema({ min: 1, max: 200 });
const BoardColumnNameSchema = userTextSchema({ min: 1, max: 100 });

export const CreateChecklistItemRequestSchema = z
  .object({
    text: ChecklistTextSchema,
    isDone: z.boolean().optional(),
  })
  .meta({ id: 'CreateChecklistItemRequest' });
export type CreateChecklistItemRequest = z.infer<
  typeof CreateChecklistItemRequestSchema
>;

export const UpdateChecklistItemRequestSchema = z
  .object({
    text: ChecklistTextSchema.optional(),
    isDone: z.boolean().optional(),
  })
  .refine((body) => body.text !== undefined || body.isDone !== undefined, {
    message: 'Give text or isDone',
  })
  .meta({ id: 'UpdateChecklistItemRequest' });
export type UpdateChecklistItemRequest = z.infer<
  typeof UpdateChecklistItemRequestSchema
>;

export const CreateTaskRequestSchema = z
  .object({
    title: TaskTitleSchema,
    description: TaskDescriptionSchema.optional(),
    // Default: the first status by (position, id). All statuses are listed by
    // GET /api/workspaces/{id}/projects/{projectId}/tasks/statuses.
    statusId: idSchema
      .describe(
        'A status of this project. Without it the task goes to the first status by (position, id). GET /api/workspaces/{id}/projects/{projectId}/tasks/statuses lists every status of the project, including empty ones.',
      )
      .optional(),
    // A member of the same project; null/absent means unassigned.
    assigneeId: idSchema.nullable().optional(),
    priority: TaskPrioritySchema.optional(),
    dueDate: TaskDateSchema.nullable().optional(),
    checklist: z.array(CreateChecklistItemRequestSchema).optional(),
    source: TaskSourceSchema.nullable().optional(),
  })
  .meta({ id: 'CreateTaskRequest' });
export type CreateTaskRequest = z.infer<typeof CreateTaskRequestSchema>;

export const UpdateTaskRequestSchema = z
  .object({
    title: TaskTitleSchema.optional(),
    description: TaskDescriptionSchema.optional(),
    statusId: idSchema
      .describe(
        'A status of this project, listed by GET /api/workspaces/{id}/projects/{projectId}/tasks/statuses.',
      )
      .optional(),
    assigneeId: idSchema.nullable().optional(),
    priority: TaskPrioritySchema.optional(),
    dueDate: TaskDateSchema.nullable().optional(),
    blockedReason: BlockedReasonSchema.nullable()
      .describe(
        'Blocked reason: 1–200 characters after trim, or `null` to clear the block.',
      )
      .optional(),
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.description !== undefined ||
      body.statusId !== undefined ||
      body.assigneeId !== undefined ||
      body.priority !== undefined ||
      body.dueDate !== undefined ||
      body.blockedReason !== undefined,
    { message: 'Give at least one field' },
  )
  .meta({ id: 'UpdateTaskRequest' });
export type UpdateTaskRequest = z.infer<typeof UpdateTaskRequestSchema>;

export const CreateBoardColumnRequestSchema = z
  .object({
    name: BoardColumnNameSchema,
  })
  .meta({ id: 'CreateBoardColumnRequest' });
export type CreateBoardColumnRequest = z.infer<
  typeof CreateBoardColumnRequestSchema
>;

export const UpdateBoardColumnRequestSchema = z
  .object({
    name: BoardColumnNameSchema,
  })
  .meta({ id: 'UpdateBoardColumnRequest' });
export type UpdateBoardColumnRequest = z.infer<
  typeof UpdateBoardColumnRequestSchema
>;

export const ReorderBoardColumnsRequestSchema = z
  .object({
    columnIds: z
      .array(idSchema)
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'Must not repeat a column',
      })
      .describe('Every column of the project exactly once, in the new order.'),
  })
  .meta({ id: 'ReorderBoardColumnsRequest' });
export type ReorderBoardColumnsRequest = z.infer<
  typeof ReorderBoardColumnsRequestSchema
>;

export const MoveTaskRequestSchema = z
  .object({
    statusId: idSchema.describe('The target column of this project.'),
    beforeTaskId: idSchema
      .nullable()
      .describe(
        'Insert before this active task of the target column, or append to the end when `null`.',
      ),
  })
  .meta({ id: 'MoveTaskRequest' });
export type MoveTaskRequest = z.infer<typeof MoveTaskRequestSchema>;

// No named schema: Nest's Swagger reads query parameters only from an inline
// object (same reason as MessageHistoryQuerySchema).
export const TaskListQuerySchema = z.object({
  statusId: idSchema
    .describe(
      'Only tasks in this status; GET /api/workspaces/{id}/projects/{projectId}/tasks/statuses lists all statuses of the project.',
    )
    .optional(),
  assigneeId: idSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  dueFrom: TaskDateSchema.optional(),
  dueTo: TaskDateSchema.optional(),
  sourceConversationId: idSchema.optional(),
  sourceMessageId: MessageIdSchema.optional(),
  archived: z
    .enum(['true', 'false'])
    .describe(
      'Only archived tasks when `true`; active tasks when `false` or omitted.',
    )
    .optional(),
});
export type TaskListQuery = z.infer<typeof TaskListQuerySchema>;

export const BoardQuerySchema = z.object({
  assigneeId: z
    .union([idSchema, z.literal('none')])
    .describe(
      'Only tasks assigned to this project member, or `none` for unassigned tasks.',
    )
    .optional(),
  priority: TaskPrioritySchema.optional(),
  dueFrom: TaskDateSchema.optional(),
  dueTo: TaskDateSchema.optional(),
});
export type BoardQuery = z.infer<typeof BoardQuerySchema>;

export const TaskIdSchema = idSchema;
export const ChecklistItemIdSchema = idSchema;
export const BoardColumnIdSchema = idSchema;
