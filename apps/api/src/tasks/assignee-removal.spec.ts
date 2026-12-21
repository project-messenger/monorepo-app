import { type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { Transaction } from '../database/database.js';
import { clearAssigneeForExcludedMember } from './assignee-removal.js';

// The database is fake (test/fake-database.ts): what the SQL finds is checked
// against real PostgreSQL in test/tasks.e2e-spec.ts. Here — the scope the
// update builds and the history rows it writes.
describe('clearAssigneeForExcludedMember', () => {
  const userId = 'user-1';
  const workspaceId = 'ws-1';
  const projectId = 'pr-1';
  const dialect = new PgDialect();

  function sqlOf(query: FakeQuery) {
    const where = query.args.where;
    if (!where || typeof where !== 'object' || !('queryChunks' in where)) {
      throw new Error('The query has no SQL where condition');
    }
    return dialect.sqlToQuery(where as SQL);
  }

  it('filters workspace tasks in SQL by workspace instead of listing project ids', async () => {
    const fake = fakeDatabase([[{ name: 'Ann' }], [{ id: 'task-1' }], [], []]);

    await clearAssigneeForExcludedMember(
      fake.db as unknown as Transaction,
      { workspaceId },
      userId,
    );

    expect(fake.queries.map((query) => query.kind)).toEqual([
      'select',
      'update',
      'insert',
      'select',
    ]);
    const update = fake.queries[1];
    if (!update) throw new Error('No update query');
    const scope = sqlOf(update);
    expect(scope.sql).toContain(
      'exists (select 1 from "projects" where "projects"."id" = "tasks"."project_id" and "projects"."workspace_id" = $',
    );
    expect(scope.sql).not.toMatch(/\bin\s*\(/i);
    expect(scope.params).toHaveLength(2);
    expect(scope.params).toEqual(expect.arrayContaining([userId, workspaceId]));
    expect(scope.params).not.toContain(projectId);

    const insert = fake.queries[2];
    expect(insert?.args.values).toEqual([
      {
        taskId: 'task-1',
        userId: null,
        field: 'assignee',
        oldValue: { id: userId, label: 'Ann' },
        newValue: null,
      },
    ]);
  });

  it('scopes project removal by the single project id', async () => {
    const fake = fakeDatabase([[{ name: 'Ann' }], []]);

    await clearAssigneeForExcludedMember(
      fake.db as unknown as Transaction,
      { workspaceId, projectId },
      userId,
    );

    const update = fake.queries[1];
    if (!update) throw new Error('No update query');
    const scope = sqlOf(update);
    expect(scope.sql).toContain('"tasks"."project_id" = $');
    expect(scope.sql).not.toContain('projects');
    expect(scope.params).toHaveLength(2);
    expect(scope.params).toEqual(expect.arrayContaining([userId, projectId]));
    expect(scope.params).not.toContain(workspaceId);
  });

  it('does not update tasks for a missing user', async () => {
    const fake = fakeDatabase([[]]);

    await clearAssigneeForExcludedMember(
      fake.db as unknown as Transaction,
      { workspaceId },
      userId,
    );

    expect(fake.queries.map((query) => query.kind)).toEqual(['select']);
  });

  it('inserts history and selects cards in batches to stay under the parameter limit', async () => {
    const affected = Array.from({ length: 1001 }, (_, index) => ({
      id: `task-${index + 1}`,
    }));
    const fake = fakeDatabase([[{ name: 'Ann' }], affected, [], [], [], []]);

    const cards = await clearAssigneeForExcludedMember(
      fake.db as unknown as Transaction,
      { workspaceId },
      userId,
    );

    expect(cards).toEqual([]);
    expect(fake.queries.map((query) => query.kind)).toEqual([
      'select',
      'update',
      'insert',
      'insert',
      'select',
      'select',
    ]);
    expect(fake.queries[2]?.args.values).toHaveLength(1000);
    expect(fake.queries[3]?.args.values).toHaveLength(1);
    const firstCards = sqlOf(fake.queries[4]!);
    const secondCards = sqlOf(fake.queries[5]!);
    expect(firstCards.params).toHaveLength(1000);
    expect(secondCards.params).toEqual(['task-1001']);
  });
});
