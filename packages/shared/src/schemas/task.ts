import { z } from "zod";

// Task board payloads sent over WebSocket (KAN-121). The task and column
// schemas are also used by the API's HTTP contract, like MessageSchema.

// A UUID in lower case, as PostgreSQL returns it.
const IdSchema = z.uuid().toLowerCase();

/** The largest PostgreSQL `bigint`: a larger number fails in the database. */
const MAX_BIGINT = BigInt("9223372036854775807");

/** A positive message id (`bigint`) as a decimal string. */
const MessageIdSchema = z
  .string()
  .max(19)
  .regex(/^[1-9][0-9]{0,18}$/)
  // Only digits reach BigInt: Zod runs refine even when the regex failed.
  // The length check keeps huge strings away from BigInt.
  .refine(
    (value) =>
      !/^[0-9]+$/.test(value) ||
      value.length > 19 ||
      BigInt(value) <= MAX_BIGINT,
    { message: "Too large" },
  )
  .describe(
    "A positive message id as a decimal string, at most 9223372036854775807 (bigint max)",
  );

/** Task priority (KAN-122). */
export const TaskPrioritySchema = z
  .enum(["low", "medium", "high", "urgent"])
  .meta({ id: "TaskPriority" });
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

/** A user as shown in a task: its author, assignee or history actor. */
export const TaskUserSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
  })
  .meta({ id: "TaskUser" });
export type TaskUser = z.infer<typeof TaskUserSchema>;

/** A task's status as the API returns it. */
export const TaskStatusSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
  })
  .meta({ id: "TaskStatus" });
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/** A task's source: a channel message of the same project. */
export const TaskSourceSchema = z
  .object({
    conversationId: IdSchema,
    messageId: MessageIdSchema,
  })
  .meta({ id: "TaskSource" });
export type TaskSource = z.infer<typeof TaskSourceSchema>;

/**
 * A catalog task: the short card of the board and task list (no description
 * or checklist). `blockedReason` is `null` when the task is not blocked
 * (KAN-121).
 */
export const TaskCardSchema = z
  .object({
    id: z.uuid(),
    key: z.string(),
    number: z.number().int(),
    projectId: z.uuid(),
    /** The task's discussion conversation (KAN-174); read and write it like any other conversation. */
    discussionConversationId: z.uuid(),
    title: z.string(),
    status: TaskStatusSchema,
    priority: TaskPrioritySchema,
    dueDate: z.iso.date().nullable(),
    position: z.string(),
    assignee: TaskUserSchema.nullable(),
    author: TaskUserSchema,
    source: TaskSourceSchema.nullable(),
    blockedReason: z.string().nullable(),
    archivedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "TaskCard" });
export type TaskCard = z.infer<typeof TaskCardSchema>;

/** A board column: a task status with its board position (KAN-121). */
export const BoardColumnSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    position: z.string(),
  })
  .meta({ id: "BoardColumn" });
export type BoardColumn = z.infer<typeof BoardColumnSchema>;

/** One repositioned card in a `move` or `task:moved` result. */
export const TaskPositionSchema = z
  .object({
    taskId: z.uuid(),
    position: z.string(),
  })
  .meta({ id: "TaskPosition" });
export type TaskPosition = z.infer<typeof TaskPositionSchema>;

/** The answer to `PATCH .../tasks/{taskId}/move` and the `task:moved` event. */
export const TaskMoveResultSchema = z
  .object({
    task: TaskCardSchema,
    positions: z.array(TaskPositionSchema),
  })
  .meta({ id: "TaskMoveResult" });
export type TaskMoveResult = z.infer<typeof TaskMoveResultSchema>;

/** The `task:deleted` event payload (KAN-121). */
export const TaskDeletedPayloadSchema = z
  .object({
    taskId: z.uuid(),
  })
  .meta({ id: "TaskDeletedPayload" });
export type TaskDeletedPayload = z.infer<typeof TaskDeletedPayloadSchema>;
