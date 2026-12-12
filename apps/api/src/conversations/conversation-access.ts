import { NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import { conversationMembers, conversations } from './conversations.table.js';

/**
 * The conversation, if `userId` may read it: they are in it and still a
 * member of its workspace (ADR-0019). Checked in the database on every
 * request and event, never from the socket's rooms (ADR-0011). `undefined`
 * otherwise: the caller answers "not found" for both cases.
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
      dmUserA: conversations.dmUserA,
      dmUserB: conversations.dmUserB,
      lastSeq: conversations.lastSeq,
    })
    .from(conversations)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.userId, userId),
      ),
    )
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, conversations.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .where(eq(conversations.id, conversationId));
  const [row] = lock
    ? await query.for('update', { of: conversations })
    : await query;
  return row;
}

export function conversationNotFound() {
  return new NotFoundException('Conversation not found');
}
