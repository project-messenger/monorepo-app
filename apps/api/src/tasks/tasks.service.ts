import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  eq,
  gte,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  conversationMembers,
  conversations,
  messages,
} from '../conversations/conversations.table.js';
import type { Database, Transaction } from '../database/database.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import {
  findProjectMemberAccess,
  projectNotFound,
} from '../projects/project-access.js';
import {
  canArchiveTask,
  canDeleteTask,
} from '../projects/project-permissions.js';
import { projectMembers, projects } from '../projects/projects.table.js';
import { users } from '../users/users.table.js';
import { lockMembership } from '../workspaces/workspace-locks.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import { POSITION_STEP } from './task-statuses.js';
import {
  type CreateChecklistItemRequest,
  type CreateTaskRequest,
  type HistoryValue,
  type Task,
  type TaskCard,
  type TaskChecklistItem,
  type TaskHistoryEntry,
  type TaskListQuery,
  type TaskStatus,
  type UpdateChecklistItemRequest,
  type UpdateTaskRequest,
} from './tasks.schema.js';
import {
  taskChecklistItems,
  taskHistory,
  tasks,
  taskStatuses,
} from './tasks.table.js';

const taskAuthor = alias(users, 'task_author');
const taskAssignee = alias(users, 'task_assignee');

const taskRowColumns = {
  id: tasks.id,
  projectId: tasks.projectId,
  projectKey: projects.key,
  number: tasks.number,
  title: tasks.title,
  description: tasks.description,
  statusId: tasks.statusId,
  statusName: taskStatuses.name,
  authorId: tasks.authorId,
  authorName: taskAuthor.name,
  assigneeId: tasks.assigneeId,
  assigneeName: taskAssignee.name,
  priority: tasks.priority,
  dueDate: tasks.dueDate,
  position: tasks.position,
  sourceConversationId: tasks.sourceConversationId,
  sourceMessageId: tasks.sourceMessageId,
  archivedAt: tasks.archivedAt,
  createdAt: tasks.createdAt,
  updatedAt: tasks.updatedAt,
};

const checklistColumns = {
  id: taskChecklistItems.id,
  text: taskChecklistItems.text,
  isDone: taskChecklistItems.isDone,
  position: taskChecklistItems.position,
  createdAt: taskChecklistItems.createdAt,
  updatedAt: taskChecklistItems.updatedAt,
};

type TaskRow = {
  id: string;
  projectId: string;
  projectKey: string;
  number: number;
  title: string;
  description: string;
  statusId: string;
  statusName: string;
  authorId: string;
  authorName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  priority: Task['priority'];
  dueDate: string | null;
  position: string;
  sourceConversationId: string | null;
  sourceMessageId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type ChecklistRow = {
  id: string;
  text: string;
  isDone: boolean;
  position: string;
  createdAt: Date;
  updatedAt: Date;
};

type PendingHistory = {
  field:
    | 'title'
    | 'description'
    | 'status'
    | 'priority'
    | 'dueDate'
    | 'assignee'
    | 'archived';
  oldValue: HistoryValue;
  newValue: HistoryValue;
};

function taskQuery(db: Database | Transaction) {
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
  );
}

async function findTaskRow(
  db: Database | Transaction,
  projectId: string,
  taskId: string,
): Promise<TaskRow | undefined> {
  const [row] = await taskQuery(db)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.id, taskId)))
    .limit(1);
  return row;
}

async function selectChecklist(
  db: Database | Transaction,
  taskId: string,
): Promise<TaskChecklistItem[]> {
  const rows = await db
    .select(checklistColumns)
    .from(taskChecklistItems)
    .where(eq(taskChecklistItems.taskId, taskId))
    .orderBy(asc(taskChecklistItems.position), asc(taskChecklistItems.id));
  return rows.map(toChecklistItem);
}

async function loadFullTask(
  db: Database | Transaction,
  projectId: string,
  taskId: string,
): Promise<Task> {
  const row = await findTaskRow(db, projectId, taskId);
  if (!row) throw taskNotFound();
  const checklist = await selectChecklist(db, taskId);
  return toTask(row, checklist);
}

function toTaskCard(row: TaskRow): TaskCard {
  return {
    id: row.id,
    key: `${row.projectKey}-${row.number}`,
    number: row.number,
    projectId: row.projectId,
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
    archivedAt: row.archivedAt === null ? null : row.archivedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toTask(row: TaskRow, checklist: TaskChecklistItem[]): Task {
  return {
    ...toTaskCard(row),
    description: row.description,
    checklist,
  };
}

function toChecklistItem(row: ChecklistRow): TaskChecklistItem {
  return {
    id: row.id,
    text: row.text,
    isDone: row.isDone,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function taskNotFound() {
  return new NotFoundException('Task not found');
}

function taskArchived() {
  return new ConflictException('Task is archived', {
    errorCode: 'task_archived',
  });
}

function checklistItemNotFound() {
  return new NotFoundException('Checklist item not found');
}

function deleteSourceMessageNotFound() {
  // One answer for a missing message, another project's channel and a closed
  // channel the caller is not in: it never reveals foreign channel data.
  return new NotFoundException('Message not found');
}

async function nextTaskPosition(
  tx: Transaction,
  projectId: string,
  statusId: string,
): Promise<string> {
  const [row] = await tx
    .select({ max: sql<string | null>`max(${tasks.position})` })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.statusId, statusId)));
  const current = row?.max ? BigInt(row.max) : 0n;
  return (current + POSITION_STEP).toString();
}

async function nextChecklistPosition(
  tx: Transaction,
  taskId: string,
): Promise<string> {
  const [row] = await tx
    .select({
      max: sql<string | null>`max(${taskChecklistItems.position})`,
    })
    .from(taskChecklistItems)
    .where(eq(taskChecklistItems.taskId, taskId));
  const current = row?.max ? BigInt(row.max) : 0n;
  return (current + POSITION_STEP).toString();
}

/**
 * Tasks of a project (KAN-122): list, create, read, edit, history and
 * checklist. Only project members see or change tasks — a workspace Owner or
 * Admin outside the project gets the same 404 as a stranger.
 *
 * Every mutation follows the lock order workspace membership → project member
 * access → project row `FOR UPDATE` → statuses/tasks/checklist. The project
 * row serializes task numbers and positions and also makes the project key
 * immutable after the first task (ProjectsService.update takes the same lock).
 */
@Injectable()
export class TasksService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async findAll(
    userId: string,
    workspaceId: string,
    projectId: string,
    query: TaskListQuery,
  ): Promise<TaskCard[]> {
    await findProjectMemberAccess(this.db, userId, workspaceId, projectId);
    const conditions: SQL[] = [
      eq(tasks.projectId, projectId),
      query.archived === 'true'
        ? isNotNull(tasks.archivedAt)
        : isNull(tasks.archivedAt),
    ];
    if (query.statusId !== undefined) {
      conditions.push(eq(tasks.statusId, query.statusId));
    }
    if (query.assigneeId !== undefined) {
      conditions.push(eq(tasks.assigneeId, query.assigneeId));
    }
    if (query.priority !== undefined) {
      conditions.push(eq(tasks.priority, query.priority));
    }
    if (query.dueFrom !== undefined) {
      conditions.push(gte(tasks.dueDate, query.dueFrom));
    }
    if (query.dueTo !== undefined) {
      conditions.push(lte(tasks.dueDate, query.dueTo));
    }
    if (query.sourceConversationId !== undefined) {
      conditions.push(
        eq(tasks.sourceConversationId, query.sourceConversationId),
      );
    }
    if (query.sourceMessageId !== undefined) {
      conditions.push(eq(tasks.sourceMessageId, query.sourceMessageId));
    }
    const rows = await taskQuery(this.db)
      .where(and(...conditions))
      .orderBy(
        asc(taskStatuses.position),
        asc(taskStatuses.id),
        asc(tasks.position),
        asc(tasks.id),
      );
    return rows.map(toTaskCard);
  }

  async findOne(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
  ): Promise<Task> {
    await findProjectMemberAccess(this.db, userId, workspaceId, projectId);
    const row = await findTaskRow(this.db, projectId, taskId);
    if (!row) throw taskNotFound();
    const checklist = await selectChecklist(this.db, taskId);
    return toTask(row, checklist);
  }

  /** All statuses of a project, including empty ones, for its members. */
  async findStatuses(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<TaskStatus[]> {
    await findProjectMemberAccess(this.db, userId, workspaceId, projectId);
    return this.db
      .select({ id: taskStatuses.id, name: taskStatuses.name })
      .from(taskStatuses)
      .where(eq(taskStatuses.projectId, projectId))
      .orderBy(asc(taskStatuses.position), asc(taskStatuses.id));
  }

  async create(
    userId: string,
    workspaceId: string,
    projectId: string,
    body: CreateTaskRequest,
  ): Promise<Task> {
    return withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        await findProjectMemberAccess(tx, userId, workspaceId, projectId);
        await lockProject(tx, projectId);

        const status = await resolveStatus(tx, projectId, body.statusId);
        if (body.assigneeId !== undefined && body.assigneeId !== null) {
          await requireProjectMember(tx, projectId, body.assigneeId);
        }
        let source: { conversationId: string; messageId: string } | null = null;
        if (body.source !== undefined && body.source !== null) {
          await requireAccessibleChannelMessage(
            tx,
            userId,
            projectId,
            body.source.conversationId,
            body.source.messageId,
          );
          source = body.source;
        }

        // The number comes from the project row: no gaps, no duplicates, and
        // a rollback returns it.
        const [counter] = await tx
          .update(projects)
          .set({
            nextTaskNumber: sql`${projects.nextTaskNumber} + 1`,
          })
          .where(eq(projects.id, projectId))
          .returning({ next: projects.nextTaskNumber });
        if (!counter) throw projectNotFound();
        const number = counter.next - 1;

        const position = await nextTaskPosition(tx, projectId, status.id);
        const [inserted] = await tx
          .insert(tasks)
          .values({
            projectId,
            number,
            title: body.title,
            description: body.description ?? '',
            statusId: status.id,
            authorId: userId,
            assigneeId: body.assigneeId ?? null,
            priority: body.priority ?? 'medium',
            dueDate: body.dueDate ?? null,
            position,
            sourceConversationKind: 'channel',
            sourceConversationId: source?.conversationId ?? null,
            sourceMessageId: source?.messageId ?? null,
          })
          .returning({ id: tasks.id });
        if (!inserted) throw taskNotFound();

        const checklist = body.checklist ?? [];
        if (checklist.length > 0) {
          await tx.insert(taskChecklistItems).values(
            checklist.map((item, index) => ({
              taskId: inserted.id,
              text: item.text,
              isDone: item.isDone ?? false,
              position: ((BigInt(index) + 1n) * POSITION_STEP).toString(),
            })),
          );
        }
        return loadFullTask(tx, projectId, inserted.id);
      }),
    );
  }

  async update(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
    body: UpdateTaskRequest,
  ): Promise<Task> {
    return withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        await findProjectMemberAccess(tx, userId, workspaceId, projectId);
        await lockProject(tx, projectId);
        const current = await findTaskRow(tx, projectId, taskId);
        if (!current) throw taskNotFound();
        if (current.archivedAt !== null) throw taskArchived();

        const changes: Partial<typeof tasks.$inferInsert> = {};
        const history: PendingHistory[] = [];

        if (body.title !== undefined && body.title !== current.title) {
          changes.title = body.title;
          history.push({
            field: 'title',
            oldValue: current.title,
            newValue: body.title,
          });
        }
        if (
          body.description !== undefined &&
          body.description !== current.description
        ) {
          changes.description = body.description;
          history.push({
            field: 'description',
            oldValue: current.description,
            newValue: body.description,
          });
        }
        if (body.priority !== undefined && body.priority !== current.priority) {
          changes.priority = body.priority;
          history.push({
            field: 'priority',
            oldValue: current.priority,
            newValue: body.priority,
          });
        }
        if (body.dueDate !== undefined && body.dueDate !== current.dueDate) {
          changes.dueDate = body.dueDate;
          history.push({
            field: 'dueDate',
            oldValue: current.dueDate,
            newValue: body.dueDate,
          });
        }
        if (
          body.assigneeId !== undefined &&
          body.assigneeId !== current.assigneeId
        ) {
          let nextAssignee: { id: string; name: string } | null = null;
          if (body.assigneeId !== null) {
            nextAssignee = await requireProjectMember(
              tx,
              projectId,
              body.assigneeId,
            );
          }
          changes.assigneeId = nextAssignee?.id ?? null;
          history.push({
            field: 'assignee',
            oldValue:
              current.assigneeId === null
                ? null
                : {
                    id: current.assigneeId,
                    label: current.assigneeName ?? '',
                  },
            newValue:
              nextAssignee === null
                ? null
                : { id: nextAssignee.id, label: nextAssignee.name },
          });
        }
        if (body.statusId !== undefined && body.statusId !== current.statusId) {
          const [target] = await tx
            .select({ id: taskStatuses.id, name: taskStatuses.name })
            .from(taskStatuses)
            .where(
              and(
                eq(taskStatuses.id, body.statusId),
                eq(taskStatuses.projectId, projectId),
              ),
            );
          if (!target) throw invalidStatus();
          changes.statusId = target.id;
          changes.position = await nextTaskPosition(tx, projectId, target.id);
          history.push({
            field: 'status',
            oldValue: { id: current.statusId, label: current.statusName },
            newValue: { id: target.id, label: target.name },
          });
        }

        if (history.length === 0) {
          return loadFullTask(tx, projectId, taskId);
        }
        changes.updatedAt = new Date();
        await tx
          .update(tasks)
          .set(changes)
          .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
        await tx.insert(taskHistory).values(
          history.map((entry) => ({
            taskId,
            userId,
            field: entry.field,
            oldValue: entry.oldValue,
            newValue: entry.newValue,
          })),
        );
        return loadFullTask(tx, projectId, taskId);
      }),
    );
  }

  /**
   * Archives a task (KAN-122). Only a Project Admin. The task keeps its
   * status, position, checklist, history and source but is hidden from active
   * lists (`GET /tasks` without `archived=true`). Archiving an archived task
   * is a no-op without a history row.
   */
  async archive(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
  ): Promise<Task> {
    return withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        const { projectRole } = await findProjectMemberAccess(
          tx,
          userId,
          workspaceId,
          projectId,
        );
        if (!canArchiveTask(projectRole)) {
          throw new ForbiddenException(
            'Only a Project Admin may archive tasks',
          );
        }
        await lockProject(tx, projectId);
        const current = await findTaskRow(tx, projectId, taskId);
        if (!current) throw taskNotFound();
        if (current.archivedAt !== null) {
          return loadFullTask(tx, projectId, taskId);
        }
        const now = new Date();
        await tx
          .update(tasks)
          .set({ archivedAt: now, updatedAt: now })
          .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
        await tx.insert(taskHistory).values({
          taskId,
          userId,
          field: 'archived',
          oldValue: false,
          newValue: true,
        });
        return loadFullTask(tx, projectId, taskId);
      }),
    );
  }

  /**
   * Restores an archived task to active lists (KAN-122). Only a Project
   * Admin. The status, position and position in the column stay unchanged;
   * restoring an active task is a no-op without a history row.
   */
  async restore(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
  ): Promise<Task> {
    return withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        const { projectRole } = await findProjectMemberAccess(
          tx,
          userId,
          workspaceId,
          projectId,
        );
        if (!canArchiveTask(projectRole)) {
          throw new ForbiddenException(
            'Only a Project Admin may restore tasks',
          );
        }
        await lockProject(tx, projectId);
        const current = await findTaskRow(tx, projectId, taskId);
        if (!current) throw taskNotFound();
        if (current.archivedAt === null) {
          return loadFullTask(tx, projectId, taskId);
        }
        const now = new Date();
        await tx
          .update(tasks)
          .set({ archivedAt: null, updatedAt: now })
          .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
        await tx.insert(taskHistory).values({
          taskId,
          userId,
          field: 'archived',
          oldValue: true,
          newValue: false,
        });
        return loadFullTask(tx, projectId, taskId);
      }),
    );
  }

  /**
   * Permanently deletes a task (KAN-122). Only a Project Admin. Checklist
   * and history go by ON DELETE CASCADE; the task number is never reused and
   * the project key stays locked because next_task_number keeps growing.
   */
  async remove(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
  ): Promise<void> {
    return withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        const { projectRole } = await findProjectMemberAccess(
          tx,
          userId,
          workspaceId,
          projectId,
        );
        if (!canDeleteTask(projectRole)) {
          throw new ForbiddenException('Only a Project Admin may delete tasks');
        }
        await lockProject(tx, projectId);
        const deleted = await tx
          .delete(tasks)
          .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)))
          .returning({ id: tasks.id });
        if (deleted.length === 0) throw taskNotFound();
      }),
    );
  }

  async findHistory(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
  ): Promise<TaskHistoryEntry[]> {
    await findProjectMemberAccess(this.db, userId, workspaceId, projectId);
    const [task] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
    if (!task) throw taskNotFound();
    const rows = await this.db
      .select({
        id: taskHistory.id,
        field: taskHistory.field,
        oldValue: taskHistory.oldValue,
        newValue: taskHistory.newValue,
        createdAt: taskHistory.createdAt,
        authorId: users.id,
        authorName: users.name,
      })
      .from(taskHistory)
      .leftJoin(users, eq(users.id, taskHistory.userId))
      .where(eq(taskHistory.taskId, taskId))
      .orderBy(asc(taskHistory.createdAt), asc(taskHistory.id));
    return rows.map((row) => ({
      id: row.id,
      author:
        row.authorId === null
          ? null
          : { id: row.authorId, name: row.authorName ?? '' },
      field: row.field,
      oldValue: row.oldValue,
      newValue: row.newValue,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async addChecklistItem(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
    body: CreateChecklistItemRequest,
  ): Promise<TaskChecklistItem> {
    return withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        await findProjectMemberAccess(tx, userId, workspaceId, projectId);
        await lockProject(tx, projectId);
        await requireActiveTask(tx, projectId, taskId);
        const position = await nextChecklistPosition(tx, taskId);
        const [inserted] = await tx
          .insert(taskChecklistItems)
          .values({
            taskId,
            text: body.text,
            isDone: body.isDone ?? false,
            position,
          })
          .returning(checklistColumns);
        if (!inserted) throw checklistItemNotFound();
        return toChecklistItem(inserted);
      }),
    );
  }

  async updateChecklistItem(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
    itemId: string,
    body: UpdateChecklistItemRequest,
  ): Promise<TaskChecklistItem> {
    return withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        await findProjectMemberAccess(tx, userId, workspaceId, projectId);
        await lockProject(tx, projectId);
        await requireActiveTask(tx, projectId, taskId);
        const [item] = await tx
          .select(checklistColumns)
          .from(taskChecklistItems)
          .where(
            and(
              eq(taskChecklistItems.id, itemId),
              eq(taskChecklistItems.taskId, taskId),
            ),
          );
        if (!item) throw checklistItemNotFound();
        const changes: Partial<typeof taskChecklistItems.$inferInsert> = {};
        if (body.text !== undefined && body.text !== item.text) {
          changes.text = body.text;
        }
        if (body.isDone !== undefined && body.isDone !== item.isDone) {
          changes.isDone = body.isDone;
        }
        if (changes.text === undefined && changes.isDone === undefined) {
          return toChecklistItem(item);
        }
        changes.updatedAt = new Date();
        const [updated] = await tx
          .update(taskChecklistItems)
          .set(changes)
          .where(
            and(
              eq(taskChecklistItems.id, itemId),
              eq(taskChecklistItems.taskId, taskId),
            ),
          )
          .returning(checklistColumns);
        if (!updated) throw checklistItemNotFound();
        return toChecklistItem(updated);
      }),
    );
  }

  async removeChecklistItem(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
    itemId: string,
  ): Promise<void> {
    await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        await findProjectMemberAccess(tx, userId, workspaceId, projectId);
        await lockProject(tx, projectId);
        await requireActiveTask(tx, projectId, taskId);
        const deleted = await tx
          .delete(taskChecklistItems)
          .where(
            and(
              eq(taskChecklistItems.id, itemId),
              eq(taskChecklistItems.taskId, taskId),
            ),
          )
          .returning({ id: taskChecklistItems.id });
        if (deleted.length === 0) throw checklistItemNotFound();
      }),
    );
  }
}

async function lockProject(tx: Transaction, projectId: string) {
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .for('update');
  if (!project) throw projectNotFound();
  return project;
}

async function resolveStatus(
  tx: Transaction,
  projectId: string,
  statusId: string | undefined,
): Promise<{ id: string; name: string }> {
  if (statusId !== undefined) {
    const [status] = await tx
      .select({ id: taskStatuses.id, name: taskStatuses.name })
      .from(taskStatuses)
      .where(
        and(
          eq(taskStatuses.id, statusId),
          eq(taskStatuses.projectId, projectId),
        ),
      );
    if (!status) throw invalidStatus();
    return status;
  }
  const [first] = await tx
    .select({ id: taskStatuses.id, name: taskStatuses.name })
    .from(taskStatuses)
    .where(eq(taskStatuses.projectId, projectId))
    .orderBy(asc(taskStatuses.position), asc(taskStatuses.id))
    .limit(1);
  if (!first) throw invalidStatus();
  return first;
}

function invalidStatus() {
  return new BadRequestException('The status must belong to this project');
}

async function requireProjectMember(
  tx: Transaction,
  projectId: string,
  targetId: string,
): Promise<{ id: string; name: string }> {
  const [member] = await tx
    .select({ id: users.id, name: users.name })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, targetId),
      ),
    );
  if (!member) {
    throw new BadRequestException(
      'The assignee must be a member of this project',
    );
  }
  return member;
}

async function requireAccessibleChannelMessage(
  tx: Transaction,
  userId: string,
  projectId: string,
  conversationId: string,
  messageId: string,
): Promise<void> {
  const [message] = await tx
    .select({ id: messages.id })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, conversations.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .leftJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.userId, userId),
      ),
    )
    .leftJoin(
      projectMembers,
      and(
        eq(projectMembers.projectId, conversations.projectId),
        eq(projectMembers.userId, userId),
      ),
    )
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.id, messageId),
        eq(conversations.kind, 'channel'),
        eq(conversations.projectId, projectId),
        isNotNull(projectMembers.userId),
        or(
          eq(conversations.isPrivate, false),
          isNotNull(conversationMembers.userId),
        ),
      ),
    );
  if (!message) throw deleteSourceMessageNotFound();
}

async function requireActiveTask(
  tx: Transaction,
  projectId: string,
  taskId: string,
): Promise<void> {
  const [task] = await tx
    .select({ id: tasks.id, archivedAt: tasks.archivedAt })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
  if (!task) throw taskNotFound();
  if (task.archivedAt !== null) throw taskArchived();
}
