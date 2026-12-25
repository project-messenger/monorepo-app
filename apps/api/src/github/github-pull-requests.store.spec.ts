import { fakeDatabase } from '../../test/fake-database.js';
import type { GithubPullRequestSnapshot } from './github-api.client.js';
import {
  upsertPullRequest,
  type GithubPullRequestRow,
} from './github-pull-requests.store.js';

const TIME = new Date('2026-12-22T12:00:00Z');

function existingRow(
  overrides: Partial<GithubPullRequestRow> = {},
): GithubPullRequestRow {
  return {
    id: 'pr-1',
    connectionId: 'connection-1',
    number: 55,
    title: 'Implement GIT-1',
    body: 'Closes GIT-1',
    htmlUrl: 'https://github.com/octo/messenger/pull/55',
    authorLogin: 'octocat',
    authorAvatarUrl: null,
    state: 'open',
    isDraft: false,
    headSha: 'a'.repeat(40),
    checksState: null,
    checksTotal: null,
    checksPassed: null,
    checksFailed: null,
    checksPending: null,
    checksUpdatedAt: null,
    openedProcessedAt: new Date('2026-12-22T11:00:00Z'),
    reopenedProcessedAt: null,
    reopenedProcessedDeliveryId: null,
    closedProcessedAt: null,
    closedProcessedDeliveryId: null,
    mergeProcessedAt: null,
    createdAt: new Date('2026-12-22T10:00:00Z'),
    updatedAt: TIME,
    mergedAt: null,
    closedAt: null,
    ...overrides,
  };
}

function snapshot(
  overrides: Partial<GithubPullRequestSnapshot> = {},
): GithubPullRequestSnapshot {
  return {
    number: 55,
    title: 'Implement GIT-1',
    body: 'Closes GIT-1',
    htmlUrl: 'https://github.com/octo/messenger/pull/55',
    authorLogin: 'octocat',
    authorAvatarUrl: null,
    state: 'closed',
    isDraft: false,
    headSha: 'a'.repeat(40),
    createdAt: new Date('2026-12-22T10:00:00Z'),
    updatedAt: TIME,
    merged: false,
    mergedAt: null,
    closedAt: TIME,
    ...overrides,
  };
}

describe('upsertPullRequest equal-time state conflicts', () => {
  it('treats a conflicting snapshot as stale when GitHub still has the stored state', async () => {
    const existing = existingRow({ state: 'open' });
    const { db, queries } = fakeDatabase([[existing]]);
    const resolveCurrentState = vi.fn(async () => 'open' as const);

    const result = await upsertPullRequest(db, 'connection-1', snapshot(), {
      resolveCurrentState,
    });

    expect(resolveCurrentState).toHaveBeenCalledOnce();
    expect(resolveCurrentState).toHaveBeenCalledWith(existing);
    expect(result).toMatchObject({
      row: existing,
      stale: true,
      headChanged: false,
    });
    expect(queries).toHaveLength(1);
  });

  it('accepts a conflicting snapshot when GitHub confirms the incoming state', async () => {
    const existing = existingRow({ state: 'open' });
    const updated = existingRow({ state: 'closed', closedAt: TIME });
    const { db, queries } = fakeDatabase([[existing], [updated]]);
    const resolveCurrentState = vi.fn(async () => 'closed' as const);

    const result = await upsertPullRequest(db, 'connection-1', snapshot(), {
      resolveCurrentState,
    });

    expect(resolveCurrentState).toHaveBeenCalledOnce();
    expect(resolveCurrentState).toHaveBeenCalledWith(existing);
    expect(result).toMatchObject({ row: updated, stale: false });
    expect(queries).toHaveLength(2);
    expect(queries[1]?.args.set).toMatchObject({ state: 'closed' });
  });

  it('does not call GitHub for an older snapshot or a merge regression', async () => {
    const closed = existingRow({
      state: 'closed',
      updatedAt: new Date('2026-12-22T12:00:01Z'),
    });
    const older = fakeDatabase([[closed]]);
    const resolveOlder = vi.fn(async () => 'open' as const);
    const olderResult = await upsertPullRequest(
      older.db,
      'connection-1',
      snapshot({
        state: 'open',
        closedAt: null,
        updatedAt: new Date('2026-12-22T12:00:00Z'),
      }),
      { resolveCurrentState: resolveOlder },
    );
    expect(olderResult.stale).toBe(true);
    expect(resolveOlder).not.toHaveBeenCalled();

    const merged = existingRow({ state: 'merged', mergedAt: TIME });
    const regression = fakeDatabase([[merged]]);
    const resolveMerge = vi.fn(async () => 'open' as const);
    const mergeResult = await upsertPullRequest(
      regression.db,
      'connection-1',
      snapshot({ state: 'open', closedAt: null }),
      { resolveCurrentState: resolveMerge },
    );
    expect(mergeResult.stale).toBe(true);
    expect(resolveMerge).not.toHaveBeenCalled();
  });

  it('does not call GitHub when equal-time snapshots agree on the state', async () => {
    const existing = existingRow({ state: 'open' });
    const updated = existingRow({
      state: 'open',
      title: 'Renamed',
      updatedAt: TIME,
    });
    const { db } = fakeDatabase([[existing], [updated]]);
    const resolveCurrentState = vi.fn(async () => 'open' as const);

    const result = await upsertPullRequest(
      db,
      'connection-1',
      snapshot({ state: 'open', title: 'Renamed', closedAt: null }),
      { resolveCurrentState },
    );

    expect(result.stale).toBe(false);
    expect(resolveCurrentState).not.toHaveBeenCalled();
  });
});
