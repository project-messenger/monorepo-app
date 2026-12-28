import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gte, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { BoardColumn } from '@app/shared';
import { isUniqueViolation } from '../database/constraint-violation.js';
import type { Database, Transaction } from '../database/database.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import { githubConnections } from '../github/github.table.js';
import { findProjectMemberAccess } from '../projects/project-access.js';
import { canManageBoardColumns } from '../projects/project-permissions.js';
import { projects } from '../projects/projects.table.js';
import { ProjectRoomsService } from '../realtime/project-rooms.js';
import { lockMembership } from '../workspaces/workspace-locks.js';
import { taskCardQuery, toTaskCard } from './task-rows.js';
import { POSITION_STEP } from './task-statuses.js';
import {
  type BoardColumnWithTasks,
  type BoardQuery,
  type CreateBoardColumnRequest,
  type ReorderBoardColumnsRequest,
  type UpdateBoardColumnRequest,
} from './tasks.schema.js';
import { tasks, taskStatuses } from './tasks.table.js';

// A read only snapshot: columns and cards are read as of one moment, so a
// concurrent column creation and move cannot hide an active task from the
// answer (the task moved into a column the first query did not see).
const SNAPSHOT = {
  isolationLevel: 'repeatable read',
  accessMode: 'read only',
} as const;

const boardColumnColumns = {
  id: taskStatuses.id,
  name: taskStatuses.name,
  position: taskStatuses.position,
};

/**
 * The project board (KAN-121): ordered columns with their active cards, and
 * management of the columns (task statuses). Board and move endpoints are
 * available to every project member; only a Project Admin creates, renames,
 * reorders and deletes columns. A project always keeps at least one column
 * and a column with tasks (active or archived) cannot be deleted.
 */
@Injectable()
export class BoardService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly projectRooms: ProjectRoomsService,
  ) {}

  /**
   * Every column of the project in `(position, id)` order, including empty
   * ones, with the active task cards matching all given filters. Filters do
   * not hide columns; archived tasks never appear on the board.
   */
  async findBoard(
    userId: string,
    workspaceId: string,
    projectId: string,
    query: BoardQuery,
  ): Promise<BoardColumnWithTasks[]> {
    return this.db.transaction(async (tx) => {
      await findProjectMemberAccess(tx, userId, workspaceId, projectId);
      const columns = await this.selectColumns(tx, projectId);
      const conditions: SQL[] = [
        eq(tasks.projectId, projectId),
        isNull(tasks.archivedAt),
      ];
      if (query.assigneeId !== undefined) {
        conditions.push(
          query.assigneeId === 'none'
            ? isNull(tasks.assigneeId)
            : eq(tasks.assigneeId, query.assigneeId),
        );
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
      const rows = await taskCardQuery(tx)
        .where(and(...conditions))
        .orderBy(asc(tasks.position), asc(tasks.id));
      const byColumn = new Map<string, BoardColumnWithTasks['tasks']>();
      for (const row of rows) {
        const cards = byColumn.get(row.statusId);
        const card = toTaskCard(row);
        if (cards) cards.push(card);
        else byColumn.set(row.statusId, [card]);
      }
      return columns.map((column) => ({
        ...column,
        tasks: byColumn.get(column.id) ?? [],
      }));
    }, SNAPSHOT);
  }

  /** Appends a column to the board. Only a Project Admin. */
  async createColumn(
    userId: string,
    workspaceId: string,
    projectId: string,
    body: CreateBoardColumnRequest,
  ): Promise<BoardColumn> {
    let result: { column: BoardColumn; columns: BoardColumn[] };
    try {
      result = await withDeadlockRetry(() =>
        this.db.transaction(async (tx) => {
          await this.lockManageableProject(tx, userId, workspaceId, projectId);
          const [row] = await tx
            .select({
              max: sql<string | null>`max(${taskStatuses.position})`,
            })
            .from(taskStatuses)
            .where(eq(taskStatuses.projectId, projectId));
          const position = (
            (row?.max ? BigInt(row.max) : 0n) + POSITION_STEP
          ).toString();
          const [inserted] = await tx
            .insert(taskStatuses)
            .values({ projectId, name: body.name, position })
            .returning(boardColumnColumns);
          if (!inserted) throw columnNotFound();
          const columns = await this.selectColumns(tx, projectId);
          return { column: inserted, columns };
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err, 'task_statuses_project_name_unique')) {
        throw columnNameTaken();
      }
      throw err;
    }
    this.projectRooms.emitBoardColumnsUpdated(projectId, result.columns);
    return result.column;
  }

  /** Renames a column. Only a Project Admin. The same name is a no-op. */
  async updateColumn(
    userId: string,
    workspaceId: string,
    projectId: string,
    columnId: string,
    body: UpdateBoardColumnRequest,
  ): Promise<BoardColumn> {
    let result: {
      changed: boolean;
      column: BoardColumn;
      columns: BoardColumn[];
    };
    try {
      result = await withDeadlockRetry(() =>
        this.db.transaction(async (tx) => {
          await this.lockManageableProject(tx, userId, workspaceId, projectId);
          const current = await this.findColumn(tx, projectId, columnId);
          if (!current) throw columnNotFound();
          if (current.name === body.name) {
            return { changed: false, column: current, columns: [] };
          }
          const [updated] = await tx
            .update(taskStatuses)
            .set({ name: body.name, updatedAt: new Date() })
            .where(
              and(
                eq(taskStatuses.id, columnId),
                eq(taskStatuses.projectId, projectId),
              ),
            )
            .returning(boardColumnColumns);
          if (!updated) throw columnNotFound();
          const columns = await this.selectColumns(tx, projectId);
          return { changed: true, column: updated, columns };
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err, 'task_statuses_project_name_unique')) {
        throw columnNameTaken();
      }
      throw err;
    }
    if (result.changed) {
      this.projectRooms.emitBoardColumnsUpdated(projectId, result.columns);
    }
    return result.column;
  }

  /**
   * Puts all project columns in the given order. `columnIds` must list every
   * column of the project exactly once. Only a Project Admin.
   */
  async reorderColumns(
    userId: string,
    workspaceId: string,
    projectId: string,
    body: ReorderBoardColumnsRequest,
  ): Promise<BoardColumn[]> {
    const columns = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await this.lockManageableProject(tx, userId, workspaceId, projectId);
        const current = await this.selectColumns(tx, projectId);
        const currentIds = new Set(current.map((column) => column.id));
        if (
          body.columnIds.length !== current.length ||
          new Set(body.columnIds).size !== current.length ||
          body.columnIds.some((id) => !currentIds.has(id))
        ) {
          throw new BadRequestException(
            'columnIds must list every column of this project exactly once',
          );
        }
        const now = new Date();
        for (let index = 0; index < body.columnIds.length; index += 1) {
          const columnId = body.columnIds[index]!;
          await tx
            .update(taskStatuses)
            .set({
              position: ((BigInt(index) + 1n) * POSITION_STEP).toString(),
              updatedAt: now,
            })
            .where(
              and(
                eq(taskStatuses.id, columnId),
                eq(taskStatuses.projectId, projectId),
              ),
            );
        }
        return this.selectColumns(tx, projectId);
      }),
    );
    this.projectRooms.emitBoardColumnsUpdated(projectId, columns);
    return columns;
  }

  /**
   * Deletes an empty column. Only a Project Admin. A project keeps at least
   * one column (`last_column` is checked first, before `column_not_empty`);
   * archived tasks also count as tasks of the column.
   */
  async removeColumn(
    userId: string,
    workspaceId: string,
    projectId: string,
    columnId: string,
  ): Promise<void> {
    const columns = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await this.lockManageableProject(tx, userId, workspaceId, projectId);
        const current = await this.selectColumns(tx, projectId);
        if (!current.some((column) => column.id === columnId)) {
          throw columnNotFound();
        }
        if (current.length === 1) {
          throw new ConflictException('A project keeps at least one column', {
            errorCode: 'last_column',
          });
        }
        const [withTask] = await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(
            and(eq(tasks.projectId, projectId), eq(tasks.statusId, columnId)),
          )
          .limit(1);
        if (withTask) {
          throw new ConflictException(
            'The column still has tasks, active or archived',
            { errorCode: 'column_not_empty' },
          );
        }
        // A selected GitHub auto-transition would block the delete with a
        // foreign key error; the rule becomes "do not change" (KAN-139).
        // Clearing a rule changes saved connection settings, so bump version
        // in the same transaction to invalidate stale settings requests (KAN-145).
        await tx
          .update(githubConnections)
          .set({
            version: sql`${githubConnections.version} + 1`,
            openedStatusId: sql`CASE WHEN ${githubConnections.openedStatusId} = ${columnId} THEN NULL ELSE ${githubConnections.openedStatusId} END`,
            reopenedStatusId: sql`CASE WHEN ${githubConnections.reopenedStatusId} = ${columnId} THEN NULL ELSE ${githubConnections.reopenedStatusId} END`,
            mergedStatusId: sql`CASE WHEN ${githubConnections.mergedStatusId} = ${columnId} THEN NULL ELSE ${githubConnections.mergedStatusId} END`,
            closedStatusId: sql`CASE WHEN ${githubConnections.closedStatusId} = ${columnId} THEN NULL ELSE ${githubConnections.closedStatusId} END`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(githubConnections.projectId, projectId),
              or(
                eq(githubConnections.openedStatusId, columnId),
                eq(githubConnections.reopenedStatusId, columnId),
                eq(githubConnections.mergedStatusId, columnId),
                eq(githubConnections.closedStatusId, columnId),
              ),
            ),
          );
        await tx
          .delete(taskStatuses)
          .where(
            and(
              eq(taskStatuses.id, columnId),
              eq(taskStatuses.projectId, projectId),
            ),
          );
        return this.selectColumns(tx, projectId);
      }),
    );
    this.projectRooms.emitBoardColumnsUpdated(projectId, columns);
  }

  private async lockManageableProject(
    tx: Transaction,
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<void> {
    await lockMembership(tx, userId, workspaceId);
    const { projectRole } = await findProjectMemberAccess(
      tx,
      userId,
      workspaceId,
      projectId,
    );
    if (!canManageBoardColumns(projectRole)) {
      throw new ForbiddenException(
        'Only a Project Admin may manage board columns',
      );
    }
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId))
      .for('update');
    if (!project) throw columnNotFound();
  }

  private async findColumn(
    db: Database | Transaction,
    projectId: string,
    columnId: string,
  ): Promise<BoardColumn | undefined> {
    const [row] = await db
      .select(boardColumnColumns)
      .from(taskStatuses)
      .where(
        and(
          eq(taskStatuses.id, columnId),
          eq(taskStatuses.projectId, projectId),
        ),
      )
      .limit(1);
    return row;
  }

  private selectColumns(
    db: Database | Transaction,
    projectId: string,
  ): Promise<BoardColumn[]> {
    return db
      .select(boardColumnColumns)
      .from(taskStatuses)
      .where(eq(taskStatuses.projectId, projectId))
      .orderBy(asc(taskStatuses.position), asc(taskStatuses.id));
  }
}

function columnNameTaken() {
  return new ConflictException('A column with this name already exists', {
    errorCode: 'column_name_taken',
  });
}

function columnNotFound() {
  return new NotFoundException('Board column not found');
}
