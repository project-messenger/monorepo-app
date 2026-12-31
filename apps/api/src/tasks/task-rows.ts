import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { conversations } from '../conversations/conversations.table.js';
import type { Database, Transaction } from '../database/database.js';
import { projects } from '../projects/projects.table.js';
import { users } from '../users/users.table.js';
import type { Task, TaskCard } from './tasks.schema.js';
import { tasks, taskStatuses } from './tasks.table.js';

export const taskAuthor = alias(users, 'task_author');
export const taskAssignee = alias(users, 'task_assignee');

/** Columns of a task card: everything the board and task list return. */
export const taskCardColumns = {
  id: tasks.id,
  projectId: tasks.projectId,
  projectKey: projects.key,
  number: tasks.number,
  discussionConversationId: conversations.id,
  title: tasks.title,
  statusId: tasks.statusId,
  statusName: taskStatuses.name,
  authorId: tasks.authorId,
  authorName: taskAuthor.name,
  assigneeId: tasks.assigneeId,
  assigneeName: taskAssignee.name,
  priority: tasks.priority,
  dueDate: tasks.dueDate,
  position: tasks.position,
  blockedReason: tasks.blockedReason,
  sourceConversationId: tasks.sourceConversationId,
  sourceMessageId: tasks.sourceMessageId,
  archivedAt: tasks.archivedAt,
  createdAt: tasks.createdAt,
  updatedAt: tasks.updatedAt,
};

/** Full-task columns, adding the description read only for a full task. */
export const taskRowColumns = {
  ...taskCardColumns,
  description: tasks.description,
};

export type TaskCardRow = {
  id: string;
  projectId: string;
  projectKey: string;
  number: number;
  discussionConversationId: string;
  title: string;
  statusId: string;
  statusName: string;
  authorId: string;
  authorName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  priority: Task['priority'];
  dueDate: string | null;
  position: string;
  blockedReason: string | null;
  sourceConversationId: string | null;
  sourceMessageId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type TaskRow = TaskCardRow & {
  description: string;
};

/** Tasks with every card field and the description, for full-task reads. */
export function taskQuery(db: Database | Transaction) {
  return (
    db
      .select(taskRowColumns)
      .from(tasks)
      // The key is read with the tasks themselves: a concurrent key change of
      // an empty project must not yield cards with a stale key.
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .innerJoin(
        taskStatuses,
        and(
          eq(taskStatuses.id, tasks.statusId),
          eq(taskStatuses.projectId, tasks.projectId),
        ),
      )
      .innerJoin(taskAuthor, eq(taskAuthor.id, tasks.authorId))
      .leftJoin(taskAssignee, eq(taskAssignee.id, tasks.assigneeId))
      .innerJoin(
        conversations,
        and(eq(conversations.taskId, tasks.id), eq(conversations.kind, 'task')),
      )
  );
}

/** Tasks with only card fields, so board and list reads skip descriptions. */
export function taskCardQuery(db: Database | Transaction) {
  return (
    db
      .select(taskCardColumns)
      .from(tasks)
      // Same joins as taskQuery(): the project key, names and discussion id
      // come with the cards.
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .innerJoin(
        taskStatuses,
        and(
          eq(taskStatuses.id, tasks.statusId),
          eq(taskStatuses.projectId, tasks.projectId),
        ),
      )
      .innerJoin(taskAuthor, eq(taskAuthor.id, tasks.authorId))
      .leftJoin(taskAssignee, eq(taskAssignee.id, tasks.assigneeId))
      .innerJoin(
        conversations,
        and(eq(conversations.taskId, tasks.id), eq(conversations.kind, 'task')),
      )
  );
}

export async function findTaskRow(
  db: Database | Transaction,
  projectId: string,
  taskId: string,
): Promise<TaskRow | undefined> {
  const [row] = await taskQuery(db)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.id, taskId)))
    .limit(1);
  return row;
}

export async function findTaskCardRow(
  db: Database | Transaction,
  projectId: string,
  taskId: string,
): Promise<TaskCardRow | undefined> {
  const [row] = await taskCardQuery(db)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.id, taskId)))
    .limit(1);
  return row;
}

export function toTaskCard(row: TaskCardRow): TaskCard {
  return {
    id: row.id,
    key: `${row.projectKey}-${row.number}`,
    number: row.number,
    projectId: row.projectId,
    discussionConversationId: row.discussionConversationId,
    title: row.title,
    status: { id: row.statusId, name: row.statusName },
    priority: row.priority,
    dueDate: row.dueDate,
    position: row.position,
    assignee:
      row.assigneeId === null
        ? null
        : { id: row.assigneeId, name: row.assigneeName ?? '' },
    author: { id: row.authorId, name: row.authorName },
    source:
      row.sourceConversationId !== null && row.sourceMessageId !== null
        ? {
            conversationId: row.sourceConversationId,
            messageId: row.sourceMessageId,
          }
        : null,
    blockedReason: row.blockedReason,
    archivedAt: row.archivedAt === null ? null : row.archivedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The card fields of a full task, for Socket.IO events. */
export function asTaskCard(task: Task): TaskCard {
  return {
    id: task.id,
    key: task.key,
    number: task.number,
    projectId: task.projectId,
    discussionConversationId: task.discussionConversationId,
    title: task.title,
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate,
    position: task.position,
    assignee: task.assignee,
    author: task.author,
    source: task.source,
    blockedReason: task.blockedReason,
    archivedAt: task.archivedAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}
