import { sql } from 'drizzle-orm';
import {
  type PgTableExtraConfigValue,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { conversationKind } from '../conversations/conversation-kind.js';
import {
  conversations,
  messages,
} from '../conversations/conversations.table.js';
import { projects } from '../projects/projects.table.js';
import { users } from '../users/users.table.js';
import {
  TaskHistoryFieldSchema,
  TaskPrioritySchema,
  type HistoryValue,
} from './tasks.schema.js';

/** Priority of a task (KAN-122). */
export const taskPriority = pgEnum('task_priority', TaskPrioritySchema.enum);

/** A field that task history records (KAN-122). */
export const taskHistoryField = pgEnum(
  'task_history_field',
  TaskHistoryFieldSchema.enum,
);

/**
 * A column of a project's task board (KAN-122, management KAN-121). Every
 * project gets the four base statuses on creation; a project always keeps at
 * least one. The position is a bigint with a 1024 step, sent as a decimal
 * string.
 */
export const taskStatuses = pgTable(
  'task_statuses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    name: text('name').notNull(),
    position: bigint('position', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'task_statuses_project_id_fk',
      columns: [t.projectId],
      foreignColumns: [projects.id],
    }).onDelete('cascade'),
    // One name per project without regard to case (for KAN-121 columns).
    uniqueIndex('task_statuses_project_name_unique').on(
      t.projectId,
      sql`lower(${t.name})`,
    ),
    // The pair a task's composite foreign key points at: a task status must
    // belong to the task's own project.
    unique('task_statuses_id_project_id_unique').on(t.id, t.projectId),
    // Board columns in (position, id) order (KAN-121).
    index('task_statuses_project_position_idx').on(
      t.projectId,
      t.position,
      t.id,
    ),
    check(
      'task_statuses_name_length',
      sql`char_length(${t.name}) BETWEEN 1 AND 100`,
    ),
  ],
);

/**
 * Tasks of a project (KAN-122). Number and position are assigned under the
 * project row lock; `source` is a nullable reference to a channel message.
 */
export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    statusId: uuid('status_id').notNull(),
    authorId: uuid('author_id').notNull(),
    assigneeId: uuid('assignee_id'),
    priority: taskPriority('priority').notNull().default('medium'),
    // A date without time, in the API `YYYY-MM-DD` or null.
    dueDate: date('due_date', { mode: 'string' }),
    // Position in the status column, bigint sent as a decimal string.
    position: bigint('position', { mode: 'string' }).notNull(),
    // Null when the task is not blocked; otherwise the reason (KAN-121).
    blockedReason: text('blocked_reason'),
    // Always `channel` when a source exists: a task comes only from a channel
    // message. The NOT NULL is needed for the composite foreign key to the
    // conversation to be checked (MATCH SIMPLE).
    sourceConversationKind: conversationKind('source_conversation_kind')
      .notNull()
      .default('channel'),
    sourceConversationId: uuid('source_conversation_id'),
    sourceMessageId: bigint('source_message_id', { mode: 'string' }),
    // Null while active; set when archived. Archived tasks are hidden from
    // active lists and restored by clearing the timestamp (KAN-122).
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: 'tasks_project_id_fk',
      columns: [t.projectId],
      foreignColumns: [projects.id],
    }).onDelete('cascade'),
    // The status must be a status of the task's own project.
    foreignKey({
      name: 'tasks_status_fk',
      columns: [t.statusId, t.projectId],
      foreignColumns: [taskStatuses.id, taskStatuses.projectId],
    }),
    // Authorship and history stay after a user row cannot be deleted: NO
    // ACTION makes the database refuse a physical user delete (ADR-0016).
    foreignKey({
      name: 'tasks_author_id_fk',
      columns: [t.authorId],
      foreignColumns: [users.id],
    }),
    // Nullable, and the exclusion flows clear it with an automatic history
    // entry; NO ACTION refuses a user delete that would drop the assignment
    // without history (ADR-0016).
    foreignKey({
      name: 'tasks_assignee_id_fk',
      columns: [t.assigneeId],
      foreignColumns: [users.id],
    }),
    // The source conversation must be a channel of this workspace; it is
    // checked together with the project in the service.
    foreignKey({
      name: 'tasks_source_conversation_fk',
      columns: [t.sourceConversationId, t.sourceConversationKind],
      foreignColumns: [conversations.id, conversations.kind],
    }),
    // The source message must belong to the source conversation. Deleting a
    // message clears both source columns together, keeping the task.
    foreignKey({
      name: 'tasks_source_message_fk',
      columns: [t.sourceConversationId, t.sourceMessageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('set null'),
    unique('tasks_project_number_unique').on(t.projectId, t.number),
    // The target of the task discussion's composite foreign key (KAN-174,
    // ADR-0036): a discussion points at a task of its own project.
    unique('tasks_id_project_id_unique').on(t.id, t.projectId),
    index('tasks_project_status_position_idx').on(
      t.projectId,
      t.statusId,
      t.position,
      t.id,
    ),
    // Message deletion clears tasks_source_message_fk by this pair, and the
    // conversation FK lookup starts with the first column.
    index('tasks_source_conversation_message_idx').on(
      t.sourceConversationId,
      t.sourceMessageId,
    ),
    check('tasks_title_length', sql`char_length(${t.title}) BETWEEN 1 AND 200`),
    check(
      'tasks_description_length',
      sql`char_length(${t.description}) BETWEEN 0 AND 10000`,
    ),
    check(
      'tasks_source_kind_channel',
      sql`${t.sourceConversationKind} = 'channel'`,
    ),
    check(
      'tasks_source_pair',
      sql`(${t.sourceConversationId} IS NULL) = (${t.sourceMessageId} IS NULL)`,
    ),
    check(
      'tasks_blocked_reason_length',
      sql`${t.blockedReason} IS NULL OR char_length(${t.blockedReason}) BETWEEN 1 AND 200`,
    ),
  ],
);

/** Checklist items of a task, in their position order. */
export const taskChecklistItems = pgTable(
  'task_checklist_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskId: uuid('task_id').notNull(),
    text: text('text').notNull(),
    isDone: boolean('is_done').notNull().default(false),
    position: bigint('position', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'task_checklist_items_task_id_fk',
      columns: [t.taskId],
      foreignColumns: [tasks.id],
    }).onDelete('cascade'),
    index('task_checklist_items_task_id_idx').on(t.taskId, t.position, t.id),
    check(
      'task_checklist_items_text_length',
      sql`char_length(${t.text}) BETWEEN 1 AND 200`,
    ),
  ],
);

/**
 * History of task changes. `userId` is null for automatic changes (removal of
 * an assignee with their project membership). The old/new value keeps the
 * id and label of statuses/users at the time of the change.
 */
export const taskHistory = pgTable(
  'task_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskId: uuid('task_id').notNull(),
    userId: uuid('user_id'),
    field: taskHistoryField('field').notNull(),
    oldValue: jsonb('old_value').$type<HistoryValue>(),
    newValue: jsonb('new_value').$type<HistoryValue>(),
    // clock_timestamp(), not now(): now() is the transaction start, so two
    // concurrent PATCHes could get history entries in the wrong order. The
    // timestamp must be taken after the task row lock is acquired.
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({
      name: 'task_history_task_id_fk',
      columns: [t.taskId],
      foreignColumns: [tasks.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'task_history_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }),
    index('task_history_task_created_id_idx').on(t.taskId, t.createdAt, t.id),
  ],
);
