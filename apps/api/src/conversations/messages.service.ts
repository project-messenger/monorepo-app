import { randomUUID } from 'node:crypto';
import type {
  Message,
  MessageError,
  SendMessageAck,
  SendMessagePayload,
  SyncMessagesAck,
  SyncMessagesPayload,
} from '@app/shared';
import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from '../database/constraint-violation.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import {
  conversationNotFound,
  findAccessibleConversation,
} from './conversation-access.js';
import type {
  ConversationKind,
  MessageHistoryQuery,
  MessagePage,
} from './conversations.schema.js';
import { conversations, messages } from './conversations.table.js';

/** Most messages in one `message:sync` answer. */
export const SYNC_PAGE_SIZE = 100;

/**
 * The result of saving a message for the gateway: the usual ack plus the kind
 * of the target conversation read while saving. The gateway uses the kind to
 * choose delivery rooms without another read after the commit (KAN-108).
 */
export type SendMessageResult =
  | {
      ok: true;
      message: Message;
      conversationKind: ConversationKind | null;
    }
  | { ok: false; error: MessageError };

const messageColumns = {
  id: messages.id,
  conversationId: messages.conversationId,
  seq: messages.seq,
  changeSeq: messages.changeSeq,
  clientId: messages.clientId,
  kind: messages.kind,
  userId: messages.userId,
  text: messages.text,
  savedFromConversationId: messages.savedFromConversationId,
  savedFromMessageId: messages.savedFromMessageId,
  createdAt: messages.createdAt,
};

// A read only snapshot: the messages and the conversation's counter are read
// as of one moment, so `lastChangeSeq` never skips a message (ADR-0011).
const SNAPSHOT = {
  isolationLevel: 'repeatable read',
  accessMode: 'read only',
} as const;

/**
 * Messages of a conversation (ADR-0011, ADR-0019): send, sync and history.
 * Access is checked in the database on every call (conversation-access.ts).
 * Sending returns the ack; RealtimeGateway sends `message:new`.
 */
@Injectable()
export class MessagesService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /**
   * Saves a message, or returns the one saved with the same `clientId`
   * before (a retry). Rejects only when the database fails: the gateway
   * answers `unavailable` then.
   */
  async send(
    userId: string,
    payload: SendMessagePayload,
  ): Promise<SendMessageAck> {
    const result = await this.sendWithKind(userId, payload);
    return result.ok
      ? { ok: true, message: result.message }
      : { ok: false, error: result.error };
  }

  /**
   * Same as send(), with the target conversation's kind from the save, so
   * the gateway can route `message:new` without a query after the commit.
   * The kind is null only when a concurrent `clientId` retry finds the
   * conversation gone between the two reads; the gateway then uses the chat
   * room alone.
   */
  async sendWithKind(
    userId: string,
    payload: SendMessagePayload,
  ): Promise<SendMessageResult> {
    try {
      return await withDeadlockRetry(() =>
        this.db.transaction((tx) =>
          this.sendInTransaction(tx, userId, payload),
        ),
      );
    } catch (err) {
      // The source of a saved copy was deleted between the check and the
      // INSERT: the FK points nowhere, so the copy cannot be saved. The text
      // is saved only when the source existed at send time.
      if (isForeignKeyViolation(err, 'messages_saved_from_fk')) {
        return { ok: false, error: 'not_found' };
      }
      // The same `clientId` in another conversation at the same moment: the
      // conversation locks don't make them wait for each other, the unique
      // index does.
      if (!isUniqueViolation(err, 'messages_user_client_id_unique')) throw err;
      const existing = await this.findByClientId(
        this.db,
        userId,
        payload.clientId,
      );
      if (!existing || existing.conversationId !== payload.conversationId) {
        return { ok: false, error: 'invalid_payload' };
      }
      return {
        ok: true,
        message: existing,
        conversationKind: await this.conversationKindOf(
          this.db,
          existing.conversationId,
        ),
      };
    }
  }

  /**
   * Changes in the conversation after `afterChangeSeq`, oldest first, at
   * most SYNC_PAGE_SIZE.
   */
  async sync(
    userId: string,
    { conversationId, afterChangeSeq }: SyncMessagesPayload,
  ): Promise<SyncMessagesAck> {
    return this.db.transaction(async (tx) => {
      const conversation = await findAccessibleConversation(
        tx,
        userId,
        conversationId,
      );
      if (!conversation) return { ok: false, error: 'not_found' };
      const rows = await tx
        .select(messageColumns)
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            afterChangeSeq === null
              ? undefined
              : gt(messages.changeSeq, afterChangeSeq),
          ),
        )
        .orderBy(asc(messages.changeSeq))
        .limit(SYNC_PAGE_SIZE + 1);
      return {
        ok: true,
        messages: rows.slice(0, SYNC_PAGE_SIZE).map(toMessage),
        hasMore: rows.length > SYNC_PAGE_SIZE,
        lastChangeSeq: conversation.lastSeq,
      };
    }, SNAPSHOT);
  }

  /**
   * Writes a system message inside the caller's transaction (KAN-106): the
   * server chooses the text, the author is none. The caller broadcasts it as
   * `message:new` after the commit (`RealtimeRooms.emitNewMessage`).
   */
  async addSystemMessage(
    tx: Transaction,
    conversationId: string,
    text: string,
  ): Promise<Message> {
    const [updated] = await tx
      .update(conversations)
      .set({
        lastSeq: sql`${conversations.lastSeq} + 1`,
        lastMessageAt: sql`clock_timestamp()`,
      })
      .where(eq(conversations.id, conversationId))
      .returning({
        lastSeq: conversations.lastSeq,
        lastMessageAt: conversations.lastMessageAt,
      });
    if (!updated) throw conversationNotFound();
    const { lastSeq, lastMessageAt } = updated;
    const [row] = await tx
      .insert(messages)
      .values({
        conversationId,
        kind: 'system',
        userId: null,
        // Random: no client retries a system message. The unique index on
        // (user_id, client_id) ignores NULL user_id rows anyway.
        clientId: randomUUID(),
        seq: lastSeq,
        changeSeq: lastSeq,
        text,
        createdAt: lastMessageAt ?? undefined,
      })
      .returning(messageColumns);
    return toMessage(row);
  }

  /** A page of history, oldest first. 404 without access. */
  async findPage(
    userId: string,
    conversationId: string,
    { beforeSeq, limit }: MessageHistoryQuery,
  ): Promise<MessagePage> {
    return this.db.transaction(async (tx) => {
      const conversation = await findAccessibleConversation(
        tx,
        userId,
        conversationId,
      );
      if (!conversation) throw conversationNotFound();
      // The latest `limit` before `beforeSeq`, then turned oldest first.
      const rows = await tx
        .select(messageColumns)
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            beforeSeq === undefined ? undefined : lt(messages.seq, beforeSeq),
          ),
        )
        .orderBy(desc(messages.seq))
        .limit(limit + 1);
      return {
        messages: rows.slice(0, limit).reverse().map(toMessage),
        hasMore: rows.length > limit,
        lastChangeSeq: conversation.lastSeq,
      };
    }, SNAPSHOT);
  }

  private async sendInTransaction(
    tx: Transaction,
    userId: string,
    { conversationId, clientId, text, savedFrom }: SendMessagePayload,
  ): Promise<SendMessageResult> {
    // Saving a copy is allowed only in the personal self chat (KAN-108). The
    // source message is checked and locked FOR KEY SHARE before the self chat
    // row: deleting the source clears existing copies and its trigger updates
    // the copy conversation's counter, so locking the self chat first would
    // let a deletion and a copy send wait for each other. The stored columns
    // stay generic, so forwarding can allow other target kinds later.
    let savedText: string | undefined;
    if (savedFrom) {
      const target = await findAccessibleConversation(
        tx,
        userId,
        conversationId,
      );
      if (!target) return { ok: false, error: 'not_found' };
      if (target.kind !== 'self') {
        return { ok: false, error: 'invalid_payload' };
      }
      const source = await findAccessibleConversation(
        tx,
        userId,
        savedFrom.conversationId,
      );
      if (!source) {
        return this.retryAfterSourceUnavailable(
          tx,
          userId,
          clientId,
          conversationId,
        );
      }
      // FOR KEY SHARE makes a concurrent source deletion finish first (its
      // ON DELETE SET NULL and trigger update wait for nothing here), then
      // this check finds no row and answers not_found. The copy's text comes
      // from the source row, not from the client payload, so the server
      // guarantees the saved copy matches the original.
      const [sourceMessage] = await tx
        .select({ id: messages.id, text: messages.text })
        .from(messages)
        .where(
          and(
            eq(messages.id, savedFrom.messageId),
            eq(messages.conversationId, savedFrom.conversationId),
          ),
        )
        .for('key share');
      if (!sourceMessage) {
        return this.retryAfterSourceUnavailable(
          tx,
          userId,
          clientId,
          conversationId,
        );
      }
      savedText = sourceMessage.text;
    }

    // Locked first: sends to one conversation take numbers one at a time, in
    // the order they commit, and a retry waits for the first try to finish.
    const conversation = await findAccessibleConversation(
      tx,
      userId,
      conversationId,
      { lock: true },
    );
    if (!conversation) return { ok: false, error: 'not_found' };

    // A retry: the first try is committed, the lock above waited for it.
    const existing = await this.findByClientId(tx, userId, clientId);
    if (existing) {
      return retryAnswer(existing, conversationId, conversation.kind);
    }

    // A direct conversation is read-only once the other person has left the
    // workspace (ADR-0019).
    const otherId =
      conversation.dmUserA === userId
        ? conversation.dmUserB
        : conversation.dmUserA;
    if (otherId !== null) {
      const [other] = await tx
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, conversation.workspaceId),
            eq(workspaceMembers.userId, otherId),
          ),
        );
      if (!other) return { ok: false, error: 'read_only' };
    }

    // `clock_timestamp()`, not `now()`: `now()` is when the transaction
    // started, before it waited for the lock, so a later `seq` could get
    // an earlier time. The message gets the same time as the conversation.
    const [{ lastSeq, lastMessageAt }] = await tx
      .update(conversations)
      .set({
        lastSeq: sql`${conversations.lastSeq} + 1`,
        lastMessageAt: sql`clock_timestamp()`,
      })
      .where(eq(conversations.id, conversationId))
      .returning({
        lastSeq: conversations.lastSeq,
        lastMessageAt: conversations.lastMessageAt,
      });
    const [row] = await tx
      .insert(messages)
      .values({
        conversationId,
        userId,
        clientId,
        seq: lastSeq,
        changeSeq: lastSeq,
        text: savedText ?? text,
        savedFromConversationId: savedFrom?.conversationId ?? null,
        savedFromMessageId: savedFrom?.messageId ?? null,
        // Set just above, so never null here.
        createdAt: lastMessageAt ?? undefined,
      })
      .returning(messageColumns);
    return {
      ok: true,
      message: toMessage(row),
      conversationKind: conversation.kind,
    };
  }

  /**
   * The source is inaccessible or gone. A first send may already hold the
   * target lock and still be about to commit the same `clientId`: lock the
   * target first so the retry waits for it and returns the saved copy. The
   * normal path keeps source → target, which avoids a deadlock with source
   * deletion; only here there is no source lock to wait on.
   */
  private async retryAfterSourceUnavailable(
    tx: Transaction,
    userId: string,
    clientId: string,
    conversationId: string,
  ): Promise<SendMessageResult> {
    const target = await findAccessibleConversation(
      tx,
      userId,
      conversationId,
      { lock: true },
    );
    if (!target) return { ok: false, error: 'not_found' };
    const existing = await this.findByClientId(tx, userId, clientId);
    return existing
      ? retryAnswer(existing, conversationId, target.kind)
      : { ok: false, error: 'not_found' };
  }

  private async conversationKindOf(
    db: Database,
    conversationId: string,
  ): Promise<ConversationKind | null> {
    const [row] = await db
      .select({ kind: conversations.kind })
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    return row?.kind ?? null;
  }

  private async findByClientId(
    db: Database | Transaction,
    userId: string,
    clientId: string,
  ): Promise<Message | undefined> {
    const [row] = await db
      .select(messageColumns)
      .from(messages)
      .where(and(eq(messages.userId, userId), eq(messages.clientId, clientId)));
    return row && toMessage(row);
  }
}

function retryAnswer(
  existing: Message,
  conversationId: string,
  conversationKind: ConversationKind,
): SendMessageResult {
  return existing.conversationId === conversationId
    ? { ok: true, message: existing, conversationKind }
    : { ok: false, error: 'invalid_payload' };
}

// The database gives a Date; the contract has an ISO string. The two source
// columns become one nullable `savedFrom` object (never leak the raw columns).
function toMessage(row: {
  id: string;
  conversationId: string;
  seq: string;
  changeSeq: string;
  clientId: string;
  kind: 'user' | 'system';
  userId: string | null;
  text: string;
  savedFromConversationId: string | null;
  savedFromMessageId: string | null;
  createdAt: Date;
}): Message {
  return {
    id: row.id,
    conversationId: row.conversationId,
    seq: row.seq,
    changeSeq: row.changeSeq,
    clientId: row.clientId,
    kind: row.kind,
    userId: row.userId,
    text: row.text,
    savedFrom:
      row.savedFromConversationId && row.savedFromMessageId
        ? {
            conversationId: row.savedFromConversationId,
            messageId: row.savedFromMessageId,
          }
        : null,
    createdAt: row.createdAt.toISOString(),
  };
}
