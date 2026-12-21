import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';
import { userTextSchema } from '../common/user-text.schema.js';

/** Task priority (KAN-122). */
export const TaskPrioritySchema = z
  .enum(['low', 'medium', 'high', 'urgent'])
  .meta({ id: 'TaskPriority' });
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

/** The fields that task history records. */
export const TaskHistoryFieldSchema = z
  .enum([
    'title',
    'description',
    'status',
    'priority',
    'dueDate',
    'assignee',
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
 * priority and dueDate; an id with the label at the time of the change for
 * status and assignee; `null` when the field was absent.
 */
export const HistoryValueSchema = z
  .union([z.string(), HistoryReferenceSchema, z.boolean(), z.null()])
  .meta({ id: 'HistoryValue' });
export type HistoryValue = z.infer<typeof HistoryValueSchema>;

/** A user as shown in a task: its author, assignee or history actor. */
export const TaskUserSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
  })
  .meta({ id: 'TaskUser' });
export type TaskUser = z.infer<typeof TaskUserSchema>;

/** A task's status as the API returns it. */
export const TaskStatusSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
  })
  .meta({ id: 'TaskStatus' });
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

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
 * A task's source: a message of a channel of the same project. Only ids:
 * access to the message, its thread and attachments is checked by the
 * conversation endpoints (KAN-122).
 *
 * `bigint` does not fit a JSON number, so the id is a decimal string. The
 * refinement caps it at PostgreSQL's bigint maximum; `.describe` makes that
 * bound visible in OpenAPI, because a refinement has no JSON Schema keyword.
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

export const TaskSourceSchema = z
  .object({
    conversationId: idSchema,
    messageId: MessageIdSchema,
  })
  .meta({ id: 'TaskSource' });
export type TaskSource = z.infer<typeof TaskSourceSchema>;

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

/** A catalog task: the short card of the task list (no description/checklist). */
export const TaskCardSchema = z
  .object({
    id: z.uuid(),
    key: z.string(),
    number: z.number().int(),
    projectId: z.uuid(),
    title: z.string(),
    status: TaskStatusSchema,
    priority: TaskPrioritySchema,
    dueDate: z.iso.date().nullable(),
    position: z.string(),
    assignee: TaskUserSchema.nullable(),
    author: TaskUserSchema,
    source: TaskSourceSchema.nullable(),
    archivedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'TaskCard' });
export type TaskCard = z.infer<typeof TaskCardSchema>;

/** The full task returned by GET, POST and PATCH. */
export const TaskSchema = TaskCardSchema.extend({
  description: z.string(),
  checklist: z.array(TaskChecklistItemSchema),
}).meta({ id: 'Task' });
export type Task = z.infer<typeof TaskSchema>;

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
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.description !== undefined ||
      body.statusId !== undefined ||
      body.assigneeId !== undefined ||
      body.priority !== undefined ||
      body.dueDate !== undefined,
    { message: 'Give at least one field' },
  )
  .meta({ id: 'UpdateTaskRequest' });
export type UpdateTaskRequest = z.infer<typeof UpdateTaskRequestSchema>;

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

export const TaskIdSchema = idSchema;
export const ChecklistItemIdSchema = idSchema;
