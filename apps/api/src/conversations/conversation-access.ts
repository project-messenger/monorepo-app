import { NotFoundException } from '@nestjs/common';
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  type AnyColumn,
} from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import { projectMembers } from '../projects/projects.table.js';
import { users } from '../users/users.table.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import {
  conversationMembers,
  conversations,
  messages,
} from './conversations.table.js';

// Who may read and send in a conversation (ADR-0019, ADR-0025, ADR-0036). A
// direct conversation, a group and a self chat need a conversation_members
// row; a self chat also needs the caller to be its owner (workspace and
// project roles never give access to somebody else's "Избранное"). A channel
// needs a project membership and, when it is closed, a channel membership. A
// task discussion needs a project membership, like an open channel; the task
// and its discussion do not require access to the source channel (KAN-174).
// Every kind also needs a workspace membership: leaving the workspace takes
// all access. `userId` may be a column for a set of users (mention validation,
// KAN-154).
export function accessibilityFilter(userId: string | AnyColumn) {
  return and(
    isNotNull(workspaceMembers.userId),
    or(
      and(eq(conversations.kind, 'dm'), isNotNull(conversationMembers.userId)),
      and(
        eq(conversations.kind, 'group'),
        isNotNull(conversationMembers.userId),
      ),
      and(
        eq(conversations.kind, 'self'),
        eq(conversations.ownerId, userId),
        isNotNull(conversationMembers.userId),
      ),
      and(
        eq(conversations.kind, 'channel'),
        isNotNull(projectMembers.userId),
        or(
          eq(conversations.isPrivate, false),
          isNotNull(conversationMembers.userId),
        ),
      ),
      and(eq(conversations.kind, 'task'), isNotNull(projectMembers.userId)),
    ),
  );
}

/**
 * Among `userIds`, the users who may read the conversation now (KAN-154):
 * the same accessibilityFilter as findAccessibleConversation(), batch-checked
 * for all mentioned users in one query. Missing and inaccessible users are
 * simply absent from the answer.
 */
export async function findAccessibleUsers(
  db: Database | Transaction,
  conversationId: string,
  userIds: readonly string[],
): Promise<{ id: string; name: string }[]> {
  if (userIds.length === 0) return [];
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(conversations, eq(conversations.id, conversationId))
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, conversations.workspaceId),
        eq(workspaceMembers.userId, users.id),
      ),
    )
    .leftJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.userId, users.id),
      ),
    )
    .leftJoin(
      projectMembers,
      and(
        eq(projectMembers.projectId, conversations.projectId),
        eq(projectMembers.userId, users.id),
      ),
    )
    .where(and(inArray(users.id, userIds), accessibilityFilter(users.id)));
}

/**
 * The conversation, if `userId` may read it: a member of it (or of its project
 * for an open channel) and still a member of its workspace (ADR-0019, KAN-106).
 * Checked in the database on every request and event, never from the socket's
 * rooms (ADR-0011). `undefined` otherwise: the caller answers "not found" for
 * both cases.
 *
 * `lock`: `FOR UPDATE` of the conversation row only, for a transaction that
 * takes the next number of the conversation's counter.
 */
export async function findAccessibleConversation(
  db: Database | Transaction,
  userId: string,
  conversationId: string,
  { lock = false }: { lock?: boolean } = {},
) {
  const query = db
    .select({
      id: conversations.id,
      workspaceId: conversations.workspaceId,
      kind: conversations.kind,
      projectId: conversations.projectId,
      name: conversations.name,
      isPrivate: conversations.isPrivate,
      dmUserA: conversations.dmUserA,
      dmUserB: conversations.dmUserB,
      lastSeq: conversations.lastSeq,
      lastMessageAt: conversations.lastMessageAt,
      createdAt: conversations.createdAt,
      // The caller's own read mark; null when they have no membership row
      // (an open channel member whose row is missing).
      memberLastReadSeq: conversationMembers.lastReadSeq,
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
    .where(
      and(eq(conversations.id, conversationId), accessibilityFilter(userId)),
    );
  const [row] = lock
    ? await query.for('update', { of: conversations })
    : await query;
  return row;
}

/**
 * The message, if `userId` may read its conversation now and the message is
 * not soft-deleted. The same accessibility filter as
 * findAccessibleConversation() is part of this one statement, so the access
 * check and the message read see one snapshot (KAN-108): a message that became
 * visible only after access was lost cannot pass this check. `lock`:
 * `FOR SHARE` of the message row only, so a physical delete and a soft delete
 * (a non-key update) wait until the caller writes its copy; a soft delete then
 * clears the new copy's link, and a copy waiting on it re-checks `deleted_at`
 * and answers not_found.
 */
export async function findAccessibleMessage(
  db: Database | Transaction,
  userId: string,
  conversationId: string,
  messageId: string,
  { lock = false }: { lock?: boolean } = {},
) {
  const query = db
    .select({ id: messages.id, text: messages.text })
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
        isNull(messages.deletedAt),
        accessibilityFilter(userId),
      ),
    );
  const [row] = lock ? await query.for('share', { of: messages }) : await query;
  return row;
}

/**
 * Ids of the conversations the user may see now: the rooms a new socket joins
 * and the conversations a returning member comes back to. With `workspaceId`:
 * only its conversations.
 */
export async function findAccessibleConversationIds(
  db: Database | Transaction,
  userId: string,
  workspaceId?: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: conversations.id })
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
    .where(
      and(
        workspaceId === undefined
          ? undefined
          : eq(conversations.workspaceId, workspaceId),
        accessibilityFilter(userId),
      ),
    );
  return rows.map((row) => row.id);
}

export function conversationNotFound() {
  return new NotFoundException('Conversation not found');
}
