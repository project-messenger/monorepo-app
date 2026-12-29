import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { MESSAGE_TEXT_MAX_LENGTH } from '@app/shared';
import {
  MessagesService,
  type IntegrationMessageResult,
} from '../conversations/messages.service.js';
import type { Transaction } from '../database/database.js';
import type { GithubPullRequestRow } from './github-pull-requests.store.js';
import {
  githubPullRequestCheckNotifications,
  githubPullRequestMessages,
  githubPullRequests,
  taskPullRequests,
} from './github.table.js';
import { tasks } from '../tasks/tasks.table.js';

export type GithubPrEvent =
  'opened' | 'merged' | 'closed' | 'reopened' | 'review_requested';

interface NotificationContext {
  id: string;
  channelId: string;
  repositoryPrivate: boolean;
}

interface ProjectContext {
  id: string;
  key: string;
}

function clean(text: string): string {
  return text.replaceAll('\u0000', '');
}

/** Integration messages obey the same 4000-character limit as user ones. */
function fitMessageText(text: string): string {
  const cleaned = clean(text).trim();
  if (cleaned.length <= MESSAGE_TEXT_MAX_LENGTH) return cleaned;
  return `${cleaned.slice(0, MESSAGE_TEXT_MAX_LENGTH - 1)}…`;
}

function checksLabel(row: GithubPullRequestRow): string {
  switch (row.checksState) {
    case null:
      return 'Проверки: нет данных';
    case 'pending':
      return `Проверки: идут (${row.checksPassed}/${row.checksTotal})`;
    case 'success':
      return `Проверки пройдены (${row.checksPassed}/${row.checksTotal})`;
    case 'failure':
      return `Проверки не пройдены (${row.checksFailed}/${row.checksTotal})`;
    case 'neutral':
      return `Проверки завершены (${row.checksTotal})`;
  }
}

function eventLabel(event: 'closed' | 'reopened' | 'review_requested'): string {
  if (event === 'closed') return 'закрыт без merge';
  if (event === 'reopened') return 'переоткрыт';
  return 'запрошено ревью';
}

/**
 * GitHub integration messages in the project's notification channel
 * (KAN-140, ADR-0027): root messages for PR opened/merged and replies in the
 * PR thread for review requests, CI results and other PR events. The text of
 * a private repository is safe (no title, author, link, checks or repository
 * name; linked task keys may be named). Messages are written in the caller's
 * webhook transaction and broadcast after commit. Replies also carry the
 * `thread_reply` notifications and `thread:state_updated` events produced in
 * that transaction (KAN-158).
 */
@Injectable()
export class GithubNotificationsService {
  constructor(
    @Inject(MessagesService) private readonly messages: MessagesService,
  ) {}

  async notifyOpened(
    tx: Transaction,
    project: ProjectContext,
    connection: NotificationContext,
    pr: GithubPullRequestRow,
  ): Promise<IntegrationMessageResult[]> {
    if (pr.openedProcessedAt !== null) return [];
    const keys = await this.linkedTaskKeys(tx, project, pr.id);
    const text = this.rootText(connection, project, pr, keys, 'opened');
    const existingRoot = await this.findRoot(tx, pr.id, connection.channelId);
    let messages: IntegrationMessageResult[];
    if (existingRoot !== undefined) {
      // Another event (e.g. a final CI result) may have created the thread
      // root before a delayed `opened` delivery. Keep one thread per PR and
      // still publish the opened event as a reply in it.
      messages = [
        await this.addIntegrationMessage(
          tx,
          connection.channelId,
          text,
          existingRoot,
        ),
      ];
    } else {
      const root = await this.addIntegrationMessage(
        tx,
        connection.channelId,
        text,
      );
      await tx.insert(githubPullRequestMessages).values({
        pullRequestId: pr.id,
        conversationId: connection.channelId,
        rootMessageId: root.message.id,
      });
      messages = [root];
    }
    await tx
      .update(githubPullRequests)
      .set({ openedProcessedAt: new Date() })
      .where(eq(githubPullRequests.id, pr.id));
    return messages;
  }

  async notifyMerged(
    tx: Transaction,
    project: ProjectContext,
    connection: NotificationContext,
    pr: GithubPullRequestRow,
  ): Promise<IntegrationMessageResult[]> {
    const keys = await this.linkedTaskKeys(tx, project, pr.id);
    const text = this.rootText(connection, project, pr, keys, 'merged');
    const root = await this.addIntegrationMessage(
      tx,
      connection.channelId,
      text,
    );
    // If the channel has no thread root yet, future replies use the merge
    // root as their root.
    const existing = await this.findRoot(tx, pr.id, connection.channelId);
    if (existing === undefined) {
      await tx.insert(githubPullRequestMessages).values({
        pullRequestId: pr.id,
        conversationId: connection.channelId,
        rootMessageId: root.message.id,
      });
    }
    return [root];
  }

  async notifyEvent(
    tx: Transaction,
    project: ProjectContext,
    connection: NotificationContext,
    pr: GithubPullRequestRow,
    event: 'closed' | 'reopened' | 'review_requested',
  ): Promise<IntegrationMessageResult[]> {
    const keys = await this.linkedTaskKeys(tx, project, pr.id);
    const { rootMessageId, messages: rootMessages } =
      await this.ensureThreadRoot(
        tx,
        connection.channelId,
        pr.id,
        this.rootText(connection, project, pr, keys, 'root'),
      );
    const replyText = this.eventText(connection, pr, keys, event);
    const reply = await this.addIntegrationMessage(
      tx,
      connection.channelId,
      replyText,
      rootMessageId,
    );
    return [...rootMessages, reply];
  }

  /**
   * Posts a final CI result (success, neutral or failure) once per head commit
   * and final state. Every sent state is stored in
   * `github_pull_request_check_notifications`: a later failure after a success
   * still reaches the thread, and a success after failure on the same commit
   * is not posted again. Returns [] when checks are still pending or this
   * result was already posted.
   */
  async notifyFinalChecksIfNeeded(
    tx: Transaction,
    project: ProjectContext,
    connection: NotificationContext,
    pr: GithubPullRequestRow,
  ): Promise<IntegrationMessageResult[]> {
    if (pr.checksState === null || pr.checksState === 'pending') return [];
    const [notified] = await tx
      .insert(githubPullRequestCheckNotifications)
      .values({
        pullRequestId: pr.id,
        headSha: pr.headSha,
        state: pr.checksState,
      })
      .onConflictDoNothing()
      .returning({ id: githubPullRequestCheckNotifications.id });
    if (!notified) return [];
    const keys = await this.linkedTaskKeys(tx, project, pr.id);
    const { rootMessageId, messages: rootMessages } =
      await this.ensureThreadRoot(
        tx,
        connection.channelId,
        pr.id,
        this.rootText(connection, project, pr, keys, 'root'),
      );
    const text = this.ciText(connection, pr, keys);
    const reply = await this.addIntegrationMessage(
      tx,
      connection.channelId,
      text,
      rootMessageId,
    );
    return [...rootMessages, reply];
  }

  private async linkedTaskKeys(
    tx: Transaction,
    project: ProjectContext,
    pullRequestId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ number: tasks.number })
      .from(taskPullRequests)
      .innerJoin(tasks, eq(tasks.id, taskPullRequests.taskId))
      .where(
        and(
          eq(taskPullRequests.pullRequestId, pullRequestId),
          isNull(taskPullRequests.dismissedAt),
          isNull(tasks.archivedAt),
        ),
      )
      .orderBy(asc(tasks.number));
    return rows.map((row) => `${project.key}-${row.number}`);
  }

  private async findRoot(
    tx: Transaction,
    pullRequestId: string,
    conversationId: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .select({ rootMessageId: githubPullRequestMessages.rootMessageId })
      .from(githubPullRequestMessages)
      .where(
        and(
          eq(githubPullRequestMessages.pullRequestId, pullRequestId),
          eq(githubPullRequestMessages.conversationId, conversationId),
        ),
      )
      .limit(1);
    return row?.rootMessageId;
  }

  private async ensureThreadRoot(
    tx: Transaction,
    conversationId: string,
    pullRequestId: string,
    rootText: string,
  ): Promise<{ rootMessageId: string; messages: IntegrationMessageResult[] }> {
    const existing = await this.findRoot(tx, pullRequestId, conversationId);
    if (existing !== undefined) {
      return { rootMessageId: existing, messages: [] };
    }
    const root = await this.addIntegrationMessage(tx, conversationId, rootText);
    await tx.insert(githubPullRequestMessages).values({
      pullRequestId,
      conversationId,
      rootMessageId: root.message.id,
    });
    return { rootMessageId: root.message.id, messages: [root] };
  }

  private addIntegrationMessage(
    tx: Transaction,
    conversationId: string,
    text: string,
    parentId?: string,
  ): Promise<IntegrationMessageResult> {
    return this.messages.addIntegrationMessage(
      tx,
      conversationId,
      fitMessageText(text),
      parentId,
    );
  }

  private safeSuffix(keys: readonly string[]): string {
    return keys.length > 0 ? ` по задаче ${keys.join(', ')}` : '';
  }

  private rootText(
    connection: NotificationContext,
    project: ProjectContext,
    pr: GithubPullRequestRow,
    keys: readonly string[],
    action: 'opened' | 'merged' | 'root',
  ): string {
    if (connection.repositoryPrivate) {
      const suffix = this.safeSuffix(keys);
      if (action === 'opened') return `PR${suffix} открыт.`;
      if (action === 'merged') return `PR${suffix} влит.`;
      return `PR${suffix}.`;
    }
    const title = clean(pr.title);
    const author = clean(pr.authorLogin);
    const checks = checksLabel(pr);
    if (action === 'opened') {
      return `PR #${pr.number} «${title}» открыт\nАвтор: @${author}\n${pr.htmlUrl}\n${checks}`;
    }
    if (action === 'merged') {
      return `PR #${pr.number} «${title}» влит\nАвтор: @${author}\n${pr.htmlUrl}\n${checks}`;
    }
    return `PR #${pr.number} «${title}» — @${author}\n${pr.htmlUrl}\n${checks}`;
  }

  private eventText(
    connection: NotificationContext,
    pr: GithubPullRequestRow,
    keys: readonly string[],
    event: 'closed' | 'reopened' | 'review_requested',
  ): string {
    const label = eventLabel(event);
    if (connection.repositoryPrivate) {
      return `PR${this.safeSuffix(keys)}: ${label}.`;
    }
    const title = clean(pr.title);
    const author = clean(pr.authorLogin);
    return `PR #${pr.number} «${title}» (@${author}): ${label}\n${pr.htmlUrl}\n${checksLabel(pr)}`;
  }

  private ciText(
    connection: NotificationContext,
    pr: GithubPullRequestRow,
    keys: readonly string[],
  ): string {
    if (connection.repositoryPrivate) {
      return pr.checksState === 'failure'
        ? `Проверки PR${this.safeSuffix(keys)} не пройдены.`
        : `Проверки PR${this.safeSuffix(keys)} завершены.`;
    }
    const title = clean(pr.title);
    const author = clean(pr.authorLogin);
    return `PR #${pr.number} «${title}» (@${author}): ${checksLabel(pr)}\n${pr.htmlUrl}`;
  }
}
