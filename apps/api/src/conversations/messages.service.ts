import { randomUUID } from 'node:crypto';
import type {
  Message,
  MessageError,
  MessageKind,
  SendMessageAck,
  SendMessagePayload,
  SyncMessagesAck,
  SyncMessagesPayload,
} from '@app/shared';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from '../database/constraint-violation.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { tasks } from '../tasks/tasks.table.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import {
  conversationNotFound,
  findAccessibleConversation,
  findAccessibleMessage,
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
  editedAt: messages.editedAt,
  deletedAt: messages.deletedAt,
  savedFromConversationId: messages.savedFromConversationId,
  savedFromMessageId: messages.savedFromMessageId,
  parentId: messages.parentId,
  createdAt: messages.createdAt,
};

type MessageRow = {
  id: string;
  conversationId: string;
  seq: string;
  changeSeq: string;
  clientId: string;
  kind: MessageKind;
  userId: string | null;
  text: string;
  editedAt: Date | null;
  deletedAt: Date | null;
  savedFromConversationId: string | null;
  savedFromMessageId: string | null;
  parentId: string | null;
  createdAt: Date;
};

/** The summary of a root message's thread, not stored in the database. */
interface ThreadSummary {
  replyCount: number;
  lastReplyAt: Date | null;
  replyParticipantIds: string[];
}

const EMPTY_THREAD_SUMMARY: ThreadSummary = {
  replyCount: 0,
  lastReplyAt: null,
  replyParticipantIds: [],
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
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly rooms: RealtimeRooms,
  ) {}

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
        message: await this.withThreadSummary(this.db, existing),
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
      const page = rows.slice(0, SYNC_PAGE_SIZE);
      return {
        ok: true,
        messages: await this.withThreadSummaries(tx, conversationId, page),
        hasMore: rows.length > SYNC_PAGE_SIZE,
        lastChangeSeq: conversation.lastSeq,
      };
    }, SNAPSHOT);
  }

  /**
   * Edits the author's live user message (KAN-148). Access, authorship, kind
   * and state are checked after the conversation row lock, so concurrent
   * edits and deletes are serialized in commit order. Takes the next
   * conversation number for `changeSeq`, keeps `seq`, `createdAt`, `parentId`
   * and `savedFrom`, and emits `message:updated` after the commit. A
   * read-only DM still allows the author to edit their own message. Mentions
   * and their notifications are not implemented yet; when they are added,
   * this transaction must recalculate them from the new text.
   */
  async edit(
    userId: string,
    conversationId: string,
    messageId: string,
    text: string,
  ): Promise<Message> {
    const result = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const conversation = await findAccessibleConversation(
          tx,
          userId,
          conversationId,
          { lock: true },
        );
        if (!conversation) throw conversationNotFound();
        const current = await this.findMessageInConversation(
          tx,
          conversationId,
          messageId,
        );
        if (!current) throw messageNotFound();
        if (current.kind !== 'user') throw messageNotEditable();
        if (current.userId !== userId) throw messageNotAuthor();
        if (current.deletedAt !== null) throw messageNotEditable();

        const [{ lastSeq }] = await tx
          .update(conversations)
          .set({ lastSeq: sql`${conversations.lastSeq} + 1` })
          .where(eq(conversations.id, conversationId))
          .returning({ lastSeq: conversations.lastSeq });
        const [row] = await tx
          .update(messages)
          .set({
            text,
            editedAt: sql`clock_timestamp()`,
            changeSeq: lastSeq,
          })
          .where(
            and(
              eq(messages.id, messageId),
              eq(messages.conversationId, conversationId),
            ),
          )
          .returning(messageColumns);
        if (!row) throw messageNotFound();
        return {
          message: await this.withThreadSummary(tx, row),
          conversationKind: conversation.kind,
        };
      }),
    );
    this.rooms.emitUpdatedMessage(
      result.message,
      result.conversationKind === 'self' ? userId : undefined,
    );
    return result.message;
  }

  /**
   * Soft-deletes the author's user message (KAN-153, ADR-0011): the row stays
   * with empty text, `deletedAt` set, the same `seq` and a new `changeSeq`;
   * there is no restore. Repeating the delete by the author returns the same
   * tombstone without a new counter number and re-emits `message:updated`
   * with the same `changeSeq` (like a repeated send): clients ignore an
   * equal `changeSeq`, and a retry can recover a missed broadcast. Soft
   * delete does not fire physical-delete actions, so it clears saved copies'
   * `savedFrom` links (the existing trigger gives each copy a new `changeSeq`
   * and its conversation a new counter number) and task sources in the same
   * transaction. Mentions and mention notifications, reactions, pins, unread
   * counters and other message-linked data added later must be cleared here
   * too.
   */
  async remove(
    userId: string,
    conversationId: string,
    messageId: string,
  ): Promise<Message> {
    const result = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const conversation = await findAccessibleConversation(
          tx,
          userId,
          conversationId,
          { lock: true },
        );
        if (!conversation) throw conversationNotFound();
        const current = await this.findMessageInConversation(
          tx,
          conversationId,
          messageId,
        );
        if (!current) throw messageNotFound();
        if (current.kind !== 'user') throw messageNotDeletable();
        if (current.userId !== userId) throw messageNotAuthor();
        if (current.deletedAt !== null) {
          return {
            message: await this.withThreadSummary(tx, current),
            conversationKind: conversation.kind,
          };
        }

        const [{ lastSeq }] = await tx
          .update(conversations)
          .set({ lastSeq: sql`${conversations.lastSeq} + 1` })
          .where(eq(conversations.id, conversationId))
          .returning({ lastSeq: conversations.lastSeq });
        const [row] = await tx
          .update(messages)
          .set({
            text: '',
            deletedAt: sql`clock_timestamp()`,
            changeSeq: lastSeq,
          })
          .where(
            and(
              eq(messages.id, messageId),
              eq(messages.conversationId, conversationId),
            ),
          )
          .returning(messageColumns);
        if (!row) throw messageNotFound();

        await tx
          .update(messages)
          .set({ savedFromConversationId: null, savedFromMessageId: null })
          .where(
            and(
              eq(messages.savedFromConversationId, conversationId),
              eq(messages.savedFromMessageId, messageId),
            ),
          );
        await tx
          .update(tasks)
          .set({ sourceConversationId: null, sourceMessageId: null })
          .where(
            and(
              eq(tasks.sourceConversationId, conversationId),
              eq(tasks.sourceMessageId, messageId),
            ),
          );

        return {
          message: await this.withThreadSummary(tx, row),
          conversationKind: conversation.kind,
        };
      }),
    );
    this.rooms.emitUpdatedMessage(
      result.message,
      result.conversationKind === 'self' ? userId : undefined,
    );
    return result.message;
  }

  /**
   * Whether the user may announce typing in the conversation (KAN-142): the
   * same rules as sending a message — the user is in the conversation and
   * still in its workspace, and a DM is not read-only because the other
   * person left the workspace. Read-only: no lock and no writes. Throws only
   * when the database fails.
   */
  async checkTypingAccess(
    userId: string,
    conversationId: string,
  ): Promise<boolean> {
    const conversation = await findAccessibleConversation(
      this.db,
      userId,
      conversationId,
    );
    if (!conversation) return false;
    return this.canWriteConversation(this.db, conversation, userId);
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
        // System messages are never replies (KAN-123).
        parentId: null,
        createdAt: lastMessageAt ?? undefined,
      })
      .returning(messageColumns);
    return toMessage(row);
  }

  /**
   * Writes a GitHub integration message inside the caller's transaction
   * (KAN-140, ADR-0027): no author, optional thread root. Returns the saved
   * message; the caller broadcasts it as `message:new` after commit.
   */
  async addIntegrationMessage(
    tx: Transaction,
    conversationId: string,
    text: string,
    parentId?: string,
  ): Promise<Message> {
    if (parentId !== undefined) {
      const [parent] = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.id, parentId),
            eq(messages.conversationId, conversationId),
            isNull(messages.parentId),
            isNull(messages.deletedAt),
            inArray(messages.kind, ['user', 'integration']),
          ),
        )
        .limit(1);
      if (!parent) throw messageNotFound();
    }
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
    const [row] = await tx
      .insert(messages)
      .values({
        conversationId,
        kind: 'integration',
        userId: null,
        clientId: randomUUID(),
        seq: updated.lastSeq,
        changeSeq: updated.lastSeq,
        text,
        parentId: parentId ?? null,
        createdAt: updated.lastMessageAt ?? undefined,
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
      // The latest `limit` roots before `beforeSeq`, then turned oldest first
      // (KAN-123: replies are only in their own thread page).
      const rows = await tx
        .select(messageColumns)
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            isNull(messages.parentId),
            beforeSeq === undefined ? undefined : lt(messages.seq, beforeSeq),
          ),
        )
        .orderBy(desc(messages.seq))
        .limit(limit + 1);
      const page = rows.slice(0, limit).reverse();
      return {
        messages: await this.withThreadSummaries(tx, conversationId, page),
        hasMore: rows.length > limit,
        lastChangeSeq: conversation.lastSeq,
      };
    }, SNAPSHOT);
  }

  /**
   * A page of the replies in a root user or integration message's thread, oldest
   * first (KAN-123, KAN-140). 404 without access to the conversation, or when
   * `messageId` is not such a root of it (a reply, a system message, a message
   * of another conversation or a missing one).
   */
  async findReplies(
    userId: string,
    conversationId: string,
    messageId: string,
    { beforeSeq, limit }: MessageHistoryQuery,
  ): Promise<MessagePage> {
    return this.db.transaction(async (tx) => {
      const conversation = await findAccessibleConversation(
        tx,
        userId,
        conversationId,
      );
      if (!conversation) throw conversationNotFound();
      const [root] = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.id, messageId),
            eq(messages.conversationId, conversationId),
            inArray(messages.kind, ['user', 'integration']),
            isNull(messages.parentId),
          ),
        );
      if (!root) throw messageNotFound();
      const rows = await tx
        .select(messageColumns)
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.parentId, messageId),
            beforeSeq === undefined ? undefined : lt(messages.seq, beforeSeq),
          ),
        )
        .orderBy(desc(messages.seq))
        .limit(limit + 1);
      return {
        // A reply has no thread of its own: toMessage() fills the empty
        // summary (0, null, []).
        messages: rows
          .slice(0, limit)
          .reverse()
          .map((row) => toMessage(row)),
        hasMore: rows.length > limit,
        lastChangeSeq: conversation.lastSeq,
      };
    }, SNAPSHOT);
  }

  private async sendInTransaction(
    tx: Transaction,
    userId: string,
    { conversationId, clientId, text, savedFrom, parentId }: SendMessagePayload,
  ): Promise<SendMessageResult> {
    // Saving a copy is allowed only in the personal self chat (KAN-108). The
    // source message is checked and locked FOR SHARE (blocking physical and
    // soft deletion) before the self chat row: deleting the source clears
    // existing copies and its trigger updates the copy conversation's
    // counter, so locking the self chat first would let a deletion and a copy
    // send wait for each other. The stored columns stay generic, so
    // forwarding can allow other target kinds later.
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
      // Access to the source and its message are checked in one statement,
      // against one snapshot, and locked FOR SHARE before the target: a
      // concurrent physical or soft source deletion waits for this copy (its
      // trigger update waits for nothing here) or finishes first, after which
      // this check re-reads `deleted_at` and answers not_found. It also cannot
      // copy a message that became visible only after access to the source
      // was revoked (READ COMMITTED would give a second SELECT a newer
      // snapshot). The copy's text comes from the source row, not from the
      // client payload, so the server guarantees the saved copy matches the
      // original.
      const sourceMessage = await findAccessibleMessage(
        tx,
        userId,
        savedFrom.conversationId,
        savedFrom.messageId,
        { lock: true },
      );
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
    // It returns the saved message with its own parentId, even if the retry
    // passes another parentId.
    const existing = await this.findByClientId(tx, userId, clientId);
    if (existing) {
      return this.retryAnswer(tx, existing, conversationId, conversation.kind);
    }

    // One-level threads (KAN-123, KAN-140): the parent is a root user or
    // integration message of this same conversation. Checked before taking the
    // next seq; a rejected parent leaves the conversation counter untouched.
    if (parentId !== undefined) {
      const [parent] = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.id, parentId),
            eq(messages.conversationId, conversationId),
            isNull(messages.parentId),
            isNull(messages.deletedAt),
            inArray(messages.kind, ['user', 'integration']),
          ),
        );
      if (!parent) return { ok: false, error: 'invalid_payload' };
    }

    // A direct conversation is read-only once the other person has left the
    // workspace (ADR-0019).
    if (!(await this.canWriteConversation(tx, conversation, userId))) {
      return { ok: false, error: 'read_only' };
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
        parentId: parentId ?? null,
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
      ? this.retryAnswer(tx, existing, conversationId, target.kind)
      : { ok: false, error: 'not_found' };
  }

  /**
   * Whether the user may write in the conversation: a DM is read-only once
   * the other person has left the workspace (ADR-0019); other kinds have no
   * such check.
   */
  private async canWriteConversation(
    db: Database | Transaction,
    conversation: {
      workspaceId: string;
      dmUserA: string | null;
      dmUserB: string | null;
    },
    userId: string,
  ): Promise<boolean> {
    const otherId =
      conversation.dmUserA === userId
        ? conversation.dmUserB
        : conversation.dmUserA;
    if (otherId === null) return true;
    const [other] = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, conversation.workspaceId),
          eq(workspaceMembers.userId, otherId),
        ),
      );
    return other !== undefined;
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

  /**
   * A saved message by author and clientId, without its thread summary: a
   * retry with another conversation returns invalid_payload, so the caller
   * checks the conversation before summarizing a root.
   */
  private async findMessageInConversation(
    db: Database | Transaction,
    conversationId: string,
    messageId: string,
  ): Promise<MessageRow | undefined> {
    const [row] = await db
      .select(messageColumns)
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.id, messageId),
        ),
      )
      .limit(1);
    return row;
  }

  private async findByClientId(
    db: Database | Transaction,
    userId: string,
    clientId: string,
  ): Promise<MessageRow | undefined> {
    const [row] = await db
      .select(messageColumns)
      .from(messages)
      .where(and(eq(messages.userId, userId), eq(messages.clientId, clientId)));
    return row;
  }

  private async retryAnswer(
    db: Database | Transaction,
    existing: MessageRow,
    conversationId: string,
    conversationKind: ConversationKind,
  ): Promise<SendMessageResult> {
    if (existing.conversationId !== conversationId) {
      return { ok: false, error: 'invalid_payload' };
    }
    return {
      ok: true,
      message: await this.withThreadSummary(db, existing),
      conversationKind,
    };
  }

  private async withThreadSummary(
    db: Database | Transaction,
    row: MessageRow,
  ): Promise<Message> {
    const [message] = await this.withThreadSummaries(db, row.conversationId, [
      row,
    ]);
    return message ?? toMessage(row);
  }

  /**
   * Adds the thread summary to root user and integration messages (KAN-123,
   * KAN-140): two batched queries for the whole page, in the caller's
   * snapshot. A reply has the empty summary; a system root cannot have
   * replies.
   */
  private async withThreadSummaries(
    db: Database | Transaction,
    conversationId: string,
    rows: MessageRow[],
  ): Promise<Message[]> {
    const rootIds = [
      ...new Set(
        rows
          .filter(
            (row) =>
              (row.kind === 'user' || row.kind === 'integration') &&
              row.parentId === null,
          )
          .map((row) => row.id),
      ),
    ];
    if (rootIds.length === 0) return rows.map((row) => toMessage(row));

    const counts = await db
      .select({
        parentId: messages.parentId,
        replyCount: sql<number>`count(*)::int`,
        // Raw SQL keeps the driver's string for timestamptz, unlike a selected
        // column; normalized to Date below.
        lastReplyAt: sql<string | Date | null>`max(${messages.createdAt})`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          inArray(messages.parentId, rootIds),
        ),
      )
      .groupBy(messages.parentId);
    // One row per distinct author of replies per root: their latest reply
    // (by time, then seq/id), used to order the authors and drop duplicates.
    const authors = await db
      .selectDistinctOn([messages.parentId, messages.userId], {
        parentId: messages.parentId,
        userId: messages.userId,
        createdAt: messages.createdAt,
        seq: messages.seq,
        id: messages.id,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          inArray(messages.parentId, rootIds),
          eq(messages.kind, 'user'),
        ),
      )
      .orderBy(
        asc(messages.parentId),
        asc(messages.userId),
        desc(messages.createdAt),
        desc(messages.seq),
        desc(messages.id),
      );

    const summaries = new Map<string, ThreadSummary>();
    for (const row of counts) {
      if (row.parentId === null) continue;
      summaries.set(row.parentId, {
        replyCount: Number(row.replyCount),
        lastReplyAt:
          row.lastReplyAt === null ? null : new Date(row.lastReplyAt),
        replyParticipantIds: [],
      });
    }
    const latestByRoot = new Map<
      string,
      { userId: string; createdAt: Date; seq: string; id: string }[]
    >();
    for (const row of authors) {
      if (row.parentId === null || row.userId === null) continue;
      const latest = latestByRoot.get(row.parentId) ?? [];
      latest.push({
        userId: row.userId,
        createdAt: row.createdAt,
        seq: row.seq,
        id: row.id,
      });
      latestByRoot.set(row.parentId, latest);
    }
    for (const [parentId, latest] of latestByRoot) {
      latest.sort(compareLatestReplies);
      const summary = summaries.get(parentId) ?? {
        replyCount: latest.length,
        lastReplyAt: latest[0]?.createdAt ?? null,
        replyParticipantIds: [],
      };
      summary.replyParticipantIds = latest.map((author) => author.userId);
      summaries.set(parentId, summary);
    }

    return rows.map((row) =>
      (row.kind === 'user' || row.kind === 'integration') &&
      row.parentId === null
        ? toMessage(row, summaries.get(row.id) ?? EMPTY_THREAD_SUMMARY)
        : toMessage(row),
    );
  }
}

function compareLatestReplies(
  a: { createdAt: Date; seq: string; id: string },
  b: { createdAt: Date; seq: string; id: string },
): number {
  const byTime = b.createdAt.getTime() - a.createdAt.getTime();
  if (byTime !== 0) return byTime;
  const bySeq = compareBigIntDesc(a.seq, b.seq);
  return bySeq !== 0 ? bySeq : compareBigIntDesc(a.id, b.id);
}

function compareBigIntDesc(a: string, b: string): number {
  const left = BigInt(a);
  const right = BigInt(b);
  return left === right ? 0 : left < right ? 1 : -1;
}

function messageNotFound() {
  return new NotFoundException('Message not found');
}

function messageNotAuthor() {
  return new ForbiddenException('Only the author can change this message', {
    errorCode: 'message_not_author',
  });
}

function messageNotEditable() {
  return new ConflictException('Message cannot be edited', {
    errorCode: 'message_not_editable',
  });
}

function messageNotDeletable() {
  return new ConflictException('Message cannot be deleted', {
    errorCode: 'message_not_deletable',
  });
}

// The database gives a Date; the contract has an ISO string. The two source
// columns become one nullable `savedFrom` object (never leak the raw columns).
// `summary` is computed for roots by withThreadSummaries(); replies and system
// messages keep the empty summary.
function toMessage(
  row: MessageRow,
  summary: ThreadSummary = EMPTY_THREAD_SUMMARY,
): Message {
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
    editedAt: row.editedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    parentId: row.parentId,
    replyCount: summary.replyCount,
    lastReplyAt: summary.lastReplyAt?.toISOString() ?? null,
    replyParticipantIds: summary.replyParticipantIds,
    createdAt: row.createdAt.toISOString(),
  };
}
