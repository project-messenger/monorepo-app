import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import { projectMembers } from '../projects/projects.table.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import { accessibilityFilter } from './conversation-access.js';
import {
  conversationMembers,
  conversations,
  messageMentions,
  messages,
} from './conversations.table.js';

/**
 * The read fields of a conversation for one member (KAN-150). `lastReadSeq`
 * is the member's high-water mark; unread counts live root user and
 * integration messages with `seq > lastReadSeq` that the member did not write
 * (system messages, thread replies, deleted messages and own messages are
 * excluded); mentions count unread messages that mention the member.
 */
export interface ConversationReadStateFields {
  lastReadSeq: string;
  unreadCount: number;
  mentionCount: number;
  firstUnreadSeq: string | null;
}

/** The state of a conversation where the user has no membership row. */
export function emptyReadState(): ConversationReadStateFields {
  return {
    lastReadSeq: '0',
    unreadCount: 0,
    mentionCount: 0,
    firstUnreadSeq: null,
  };
}

/**
 * Read states of several conversations for one user in a single query: one
 * query for the whole list (no N+1). The query itself contains
 * accessibilityFilter(), so counters are returned only while the user still
 * has access to the conversation in the same snapshot (KAN-150, ADR-0019).
 * A member of an open channel or a task discussion without a
 * conversation_members row (the old API added them after the migration; the
 * startup backfill fills channel rows in) is treated like a new member:
 * everything up to the conversation's current last_seq is read, so old
 * history is not unread and markRead() later persists that mark.
 * Conversations without access (a closed channel card seen by its Project
 * Admin, or after leaving the workspace) are absent from the answer (see
 * emptyReadState()).
 *
 * The aggregates count only live root user/integration messages newer than
 * the member's mark; a mention row joins at most once per message because
 * `(message_id, user_id)` is its primary key.
 */
export async function loadConversationReadStates(
  db: Database | Transaction,
  userId: string,
  conversationIds: readonly string[],
): Promise<Map<string, ConversationReadStateFields>> {
  const ids = [...new Set(conversationIds)];
  const states = new Map<string, ConversationReadStateFields>();
  if (ids.length === 0) return states;

  const rows = await db
    .select({
      conversationId: conversations.id,
      lastReadSeq: sql<string>`coalesce(${conversationMembers.lastReadSeq}, ${conversations.lastSeq})`,
      unreadCount: sql<number>`count(${messages.id})::int`,
      mentionCount: sql<number>`count(${messageMentions.messageId})::int`,
      firstUnreadSeq: sql<string | null>`min(${messages.seq})`,
    })
    .from(conversations)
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
    .leftJoin(
      messages,
      and(
        isNotNull(conversationMembers.userId),
        eq(messages.conversationId, conversations.id),
        isNull(messages.parentId),
        isNull(messages.deletedAt),
        inArray(messages.kind, ['user', 'integration']),
        sql`${messages.seq} > ${conversationMembers.lastReadSeq}`,
        sql`${messages.userId} is distinct from ${conversationMembers.userId}`,
      ),
    )
    .leftJoin(
      messageMentions,
      and(
        eq(messageMentions.conversationId, messages.conversationId),
        eq(messageMentions.messageId, messages.id),
        eq(messageMentions.userId, conversationMembers.userId),
      ),
    )
    .where(and(inArray(conversations.id, ids), accessibilityFilter(userId)))
    .groupBy(
      conversations.id,
      conversationMembers.lastReadSeq,
      conversations.lastSeq,
    );

  for (const row of rows) {
    states.set(row.conversationId, {
      lastReadSeq: row.lastReadSeq,
      unreadCount: Number(row.unreadCount),
      mentionCount: Number(row.mentionCount),
      firstUnreadSeq:
        row.firstUnreadSeq === null ? null : String(row.firstUnreadSeq),
    });
  }
  return states;
}

/**
 * The conversation's current last_seq as a scalar subquery, for a new member
 * insert in the same statement: the member starts with the current counter
 * and does not get the history as unread (KAN-150). The row is locked FOR
 * UPDATE while reading the counter, so a message send in progress (which
 * locks the same row before incrementing last_seq) commits first and the new
 * member starts at the new counter instead of getting that message as unread.
 */
export function conversationLastReadSeqSubquery(conversationId: string) {
  return sql<string>`(select ${conversations.lastSeq} from ${conversations} where ${conversations.id} = ${conversationId} for update)`;
}
