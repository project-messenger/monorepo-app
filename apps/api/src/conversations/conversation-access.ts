import { NotFoundException } from '@nestjs/common';
import { and, eq, isNotNull, or } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import { projectMembers } from '../projects/projects.table.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import {
  conversationMembers,
  conversations,
  messages,
} from './conversations.table.js';

// Who may read and send in a conversation (ADR-0019, ADR-0025). A direct
// conversation, a group and a self chat need a conversation_members row; a
// self chat also needs the caller to be its owner (workspace and project
// roles never give access to somebody else's "Избранное"). A channel needs a
// project membership and, when it is closed, a channel membership. Every kind
// also needs a workspace membership: leaving the workspace takes all access.
function accessibilityFilter(userId: string) {
  return or(
    and(eq(conversations.kind, 'dm'), isNotNull(conversationMembers.userId)),
    and(eq(conversations.kind, 'group'), isNotNull(conversationMembers.userId)),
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
  );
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
 * The message, if `userId` may read its conversation now. The same
 * accessibility filter as findAccessibleConversation() is part of this one
 * statement, so the access check and the message read see one snapshot
 * (KAN-108): a message that became visible only after access was lost cannot
 * pass this check. `lock`: `FOR KEY SHARE` of the message row only, to keep
 * it from being deleted until the caller writes its copy.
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
        accessibilityFilter(userId),
      ),
    );
  const [row] = lock
    ? await query.for('key share', { of: messages })
    : await query;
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
