import { and, eq, isNull } from 'drizzle-orm';
import type { GithubPullRequestSnapshot } from './github-api.client.js';
import type { Database, Transaction } from '../database/database.js';
import type { GithubPullRequest, GithubRepository } from './github.schema.js';
import {
  githubChecks,
  githubConnections,
  githubPullRequests,
  taskPullRequests,
} from './github.table.js';
import { tasks } from '../tasks/tasks.table.js';

/** Columns of a connection needed to show its repository in PR responses. */
export const CONNECTION_REPOSITORY_COLUMNS = {
  repositoryId: githubConnections.repositoryId,
  repositoryFullName: githubConnections.repositoryFullName,
  repositoryPrivate: githubConnections.repositoryPrivate,
  repositoryDefaultBranch: githubConnections.repositoryDefaultBranch,
  repositoryHtmlUrl: githubConnections.repositoryHtmlUrl,
};

export interface GithubRepositorySource {
  repositoryId: string;
  repositoryFullName: string;
  repositoryPrivate: boolean;
  repositoryDefaultBranch: string;
  repositoryHtmlUrl: string;
}

export const PR_COLUMNS = {
  id: githubPullRequests.id,
  connectionId: githubPullRequests.connectionId,
  number: githubPullRequests.number,
  title: githubPullRequests.title,
  body: githubPullRequests.body,
  htmlUrl: githubPullRequests.htmlUrl,
  authorLogin: githubPullRequests.authorLogin,
  authorAvatarUrl: githubPullRequests.authorAvatarUrl,
  state: githubPullRequests.state,
  isDraft: githubPullRequests.isDraft,
  headSha: githubPullRequests.headSha,
  checksState: githubPullRequests.checksState,
  checksTotal: githubPullRequests.checksTotal,
  checksPassed: githubPullRequests.checksPassed,
  checksFailed: githubPullRequests.checksFailed,
  checksPending: githubPullRequests.checksPending,
  checksUpdatedAt: githubPullRequests.checksUpdatedAt,
  openedProcessedAt: githubPullRequests.openedProcessedAt,
  reopenedProcessedAt: githubPullRequests.reopenedProcessedAt,
  reopenedProcessedDeliveryId: githubPullRequests.reopenedProcessedDeliveryId,
  closedProcessedAt: githubPullRequests.closedProcessedAt,
  closedProcessedDeliveryId: githubPullRequests.closedProcessedDeliveryId,
  mergeProcessedAt: githubPullRequests.mergeProcessedAt,
  createdAt: githubPullRequests.createdAt,
  updatedAt: githubPullRequests.updatedAt,
  mergedAt: githubPullRequests.mergedAt,
  closedAt: githubPullRequests.closedAt,
};

export interface GithubPullRequestRow {
  id: string;
  connectionId: string;
  number: number;
  title: string;
  body: string;
  htmlUrl: string;
  authorLogin: string;
  authorAvatarUrl: string | null;
  state: 'open' | 'merged' | 'closed';
  isDraft: boolean;
  headSha: string;
  checksState: 'pending' | 'success' | 'failure' | 'neutral' | null;
  checksTotal: number | null;
  checksPassed: number | null;
  checksFailed: number | null;
  checksPending: number | null;
  checksUpdatedAt: Date | null;
  openedProcessedAt: Date | null;
  reopenedProcessedAt: Date | null;
  reopenedProcessedDeliveryId: string | null;
  closedProcessedAt: Date | null;
  closedProcessedDeliveryId: string | null;
  mergeProcessedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  mergedAt: Date | null;
  closedAt: Date | null;
}

export type GithubCheckStateValue =
  'pending' | 'success' | 'failure' | 'neutral';

export interface GithubChecksSummary {
  state: GithubCheckStateValue;
  total: number;
  passed: number;
  failed: number;
  pending: number;
  updatedAt: Date;
}

export function summarizeChecks(
  rows: Array<{ state: GithubCheckStateValue; updatedAt: Date }>,
): GithubChecksSummary | null {
  if (rows.length === 0) return null;
  const passed = rows.filter((row) => row.state === 'success').length;
  const failed = rows.filter((row) => row.state === 'failure').length;
  const pending = rows.filter((row) => row.state === 'pending').length;
  return {
    state:
      pending > 0
        ? 'pending'
        : failed > 0
          ? 'failure'
          : passed > 0
            ? 'success'
            : 'neutral',
    total: rows.length,
    passed,
    failed,
    pending,
    updatedAt: new Date(
      Math.max(...rows.map((row) => row.updatedAt.getTime())),
    ),
  };
}

/** Recomputes the aggregate of all stored checks for one head commit. */
export async function recomputeChecksSummary(
  db: Database | Transaction,
  connectionId: string,
  headSha: string,
): Promise<GithubChecksSummary | null> {
  const rows = await db
    .select({ state: githubChecks.state, updatedAt: githubChecks.updatedAt })
    .from(githubChecks)
    .where(
      and(
        eq(githubChecks.connectionId, connectionId),
        eq(githubChecks.headSha, headSha),
      ),
    );
  return summarizeChecks(rows);
}

export function checksColumns(summary: GithubChecksSummary | null) {
  return {
    checksState: summary?.state ?? null,
    checksTotal: summary?.total ?? null,
    checksPassed: summary?.passed ?? null,
    checksFailed: summary?.failed ?? null,
    checksPending: summary?.pending ?? null,
    checksUpdatedAt: summary?.updatedAt ?? null,
  };
}

export interface GithubPullRequestUpsert {
  row: GithubPullRequestRow;
  stale: boolean;
  headChanged: boolean;
}

export function needsCurrentStateResolution(
  existing: Pick<GithubPullRequestRow, 'state' | 'updatedAt'>,
  snapshot: Pick<GithubPullRequestSnapshot, 'state' | 'merged' | 'updatedAt'>,
): boolean {
  if (snapshot.updatedAt.getTime() !== existing.updatedAt.getTime()) {
    return false;
  }
  if (existing.state === 'merged' && !snapshot.merged) return false;
  const snapshotState = snapshot.merged ? 'merged' : snapshot.state;
  return existing.state !== snapshotState;
}

export interface GithubPullRequestUpsertOptions {
  /**
   * Reads GitHub's current PR state when a snapshot with the same `updated_at`
   * disagrees with the stored state. A snapshot that differs from GitHub's
   * current state is stale; otherwise the timestamp has no decisive order.
   */
  resolveCurrentState?: (
    existing: GithubPullRequestRow,
  ) => Promise<GithubPullRequestRow['state']>;
}

export function repositoryFromConnection(
  source: GithubRepositorySource,
): GithubRepository {
  return {
    id: source.repositoryId,
    fullName: source.repositoryFullName,
    isPrivate: source.repositoryPrivate,
    defaultBranch: source.repositoryDefaultBranch,
    htmlUrl: source.repositoryHtmlUrl,
  };
}

export function toGithubPullRequest(
  row: GithubPullRequestRow,
  source: GithubRepositorySource,
): GithubPullRequest {
  return {
    id: row.id,
    repository: repositoryFromConnection(source),
    number: row.number,
    title: row.title,
    url: row.htmlUrl,
    author: {
      login: row.authorLogin,
      avatarUrl: row.authorAvatarUrl,
    },
    state: row.state,
    isDraft: row.isDraft,
    checks:
      row.checksState !== null &&
      row.checksTotal !== null &&
      row.checksPassed !== null &&
      row.checksFailed !== null &&
      row.checksPending !== null &&
      row.checksUpdatedAt !== null
        ? {
            state: row.checksState,
            total: row.checksTotal,
            passed: row.checksPassed,
            failed: row.checksFailed,
            pending: row.checksPending,
            updatedAt: row.checksUpdatedAt.toISOString(),
          }
        : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    mergedAt: row.mergedAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

function cleanText(value: string): string {
  return value.replaceAll('\u0000', '');
}

/**
 * Inserts or updates a PR from a GitHub snapshot. A changed head commit
 * resets the CI summary: the old commit's checks do not describe the new one.
 */
export async function upsertPullRequest(
  tx: Database | Transaction,
  connectionId: string,
  snapshot: GithubPullRequestSnapshot,
  options: GithubPullRequestUpsertOptions = {},
): Promise<GithubPullRequestUpsert> {
  const [existing] = await tx
    .select(PR_COLUMNS)
    .from(githubPullRequests)
    .where(
      and(
        eq(githubPullRequests.connectionId, connectionId),
        eq(githubPullRequests.number, snapshot.number),
      ),
    )
    .limit(1)
    .for('update');
  const values = {
    title: cleanText(snapshot.title),
    body: cleanText(snapshot.body),
    htmlUrl: snapshot.htmlUrl,
    authorLogin: cleanText(snapshot.authorLogin),
    authorAvatarUrl: snapshot.authorAvatarUrl,
    state: snapshot.merged ? ('merged' as const) : snapshot.state,
    isDraft: snapshot.isDraft,
    headSha: snapshot.headSha,
    updatedAt: snapshot.updatedAt,
    mergedAt: snapshot.mergedAt,
    closedAt: snapshot.closedAt,
  };
  if (existing) {
    const snapshotTime = snapshot.updatedAt.getTime();
    const existingTime = existing.updatedAt.getTime();
    // Equal timestamps are common with GitHub's second precision. A stale
    // `reopened`/`closed` snapshot must not replace an already merged PR, but
    // a legitimate merge after an open snapshot with the same time must pass.
    const regressesMerge = existing.state === 'merged' && !snapshot.merged;
    if (
      snapshotTime < existingTime ||
      (snapshotTime === existingTime && regressesMerge)
    ) {
      return { row: existing, stale: true, headChanged: false };
    }
    if (
      options.resolveCurrentState &&
      needsCurrentStateResolution(existing, snapshot)
    ) {
      const currentState = await options.resolveCurrentState(existing);
      if (currentState !== values.state) {
        return { row: existing, stale: true, headChanged: false };
      }
    }
    const headChanged = existing.headSha !== snapshot.headSha;
    const summary = headChanged
      ? await recomputeChecksSummary(tx, connectionId, snapshot.headSha)
      : null;
    const [updated] = await tx
      .update(githubPullRequests)
      .set({
        ...values,
        ...(headChanged ? checksColumns(summary) : {}),
      })
      .where(eq(githubPullRequests.id, existing.id))
      .returning(PR_COLUMNS);
    return { row: updated, stale: false, headChanged };
  }
  const summary = await recomputeChecksSummary(
    tx,
    connectionId,
    snapshot.headSha,
  );
  const [inserted] = await tx
    .insert(githubPullRequests)
    .values({
      connectionId,
      number: snapshot.number,
      ...values,
      ...checksColumns(summary),
      createdAt: snapshot.createdAt,
    })
    .returning(PR_COLUMNS);
  return { row: inserted, stale: false, headChanged: false };
}

/** Tasks with a non-dismissed link to this PR. */
export async function activeLinkedTaskIds(
  db: Database | Transaction,
  pullRequestId: string,
): Promise<string[]> {
  const rows = await db
    .select({ taskId: taskPullRequests.taskId })
    .from(taskPullRequests)
    .innerJoin(tasks, eq(tasks.id, taskPullRequests.taskId))
    .where(
      and(
        eq(taskPullRequests.pullRequestId, pullRequestId),
        isNull(taskPullRequests.dismissedAt),
        isNull(tasks.archivedAt),
      ),
    );
  return rows.map((row) => row.taskId);
}
