import { randomUUID } from 'node:crypto';
import {
  extractMentionUserIds,
  MESSAGE_PIN_LIMIT,
  MESSAGE_REACTION_EMOJIS,
  type Message,
  type MessageError,
  type MessageKind,
  type MessageMention,
  type MessageReaction,
  type MessageReactionEmoji,
  type NotificationChanged,
  type ReplyTo,
  type ReplyToKind,
  type SendMessageAck,
  type SendMessagePayload,
  type SyncMessagesAck,
  type SyncMessagesPayload,
  type ThreadState,
  type ThreadStateUpdatedPayload,
} from '@app/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { ValidationErrorResponse } from '../common/error.schema.js';
import type { Database, Transaction } from '../database/database.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from '../database/constraint-violation.js';
import { notifications } from '../notifications/notifications.table.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { tasks } from '../tasks/tasks.table.js';
import { users } from '../users/users.table.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import {
  conversationNotFound,
  findAccessibleConversation,
  findAccessibleMessage,
  findAccessibleUsers,
} from './conversation-access.js';
import type {
  ConversationKind,
  MessageHistoryQuery,
  MessagePage,
  PinnedMessage,
} from './conversations.schema.js';
import {
  conversations,
  messageMentions,
  messagePins,
  messageReactions,
  messages,
  threadSubscriptions,
} from './conversations.table.js';

/** Most messages in one `message:sync` answer. */
export const SYNC_PAGE_SIZE = 100;

/**
 * The result of saving a message for the gateway: the usual ack plus the kind
 * of the target conversation read while saving. The gateway uses the kind to
 * choose delivery rooms without another read after the commit (KAN-108).
 * A retry of a root message whose thread has subscribers also carries their
 * states, so `threadSubscribed`/`threadUnreadCount` can be personalized per
 * socket (KAN-158).
 */
export type SendMessageResult =
  | {
      ok: true;
      message: Message;
      conversationKind: ConversationKind | null;
      threadStatesByUser?: ReadonlyMap<string, ThreadState>;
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
  replyToMessageId: messages.replyToMessageId,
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
  replyToMessageId: string | null;
  createdAt: Date;
};

/** The quoted target of a reply (KAN-168), before serializing `replyTo`. */
type ReplyTargetRow = {
  id: string;
  userId: string | null;
  kind: ReplyToKind;
  text: string;
  deletedAt: Date | null;
};

/** The summary of a root message's thread, not stored in the database. */
interface ThreadSummary {
  replyCount: number;
  lastReplyAt: Date | null;
  replyParticipantIds: string[];
}

/** A `notification:changed` event to send after the transaction commits. */
export interface NotificationChange {
  userId: string;
  change: NotificationChanged;
}

/** A `thread:state_updated` event to send after the transaction commits. */
export interface ThreadStateChange {
  userId: string;
  payload: ThreadStateUpdatedPayload;
}

/**
 * A stored integration message together with the notification and thread
 * state events its creation produced. The caller broadcasts the message and
 * emits the changes after the transaction commits.
 */
export interface IntegrationMessageResult {
  message: Message;
  notificationChanges: NotificationChange[];
  threadStateChanges: ThreadStateChange[];
}

/** A mentioned user with their current display name. */
interface ResolvedMention {
  id: string;
  name: string;
}

/** One stored reaction row, before grouping by emoji into shared userIds. */
interface ReactionRow {
  messageId: string;
  userId: string;
  emoji: MessageReactionEmoji;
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
    let notificationChanges: NotificationChange[] = [];
    let threadStateChanges: ThreadStateChange[] = [];
    try {
      const result = await withDeadlockRetry(() =>
        this.db.transaction(async (tx) => {
          notificationChanges = [];
          threadStateChanges = [];
          return this.sendInTransaction(
            tx,
            userId,
            payload,
            notificationChanges,
            threadStateChanges,
          );
        }),
      );
      this.emitNotificationChanges(notificationChanges);
      this.emitThreadStateChanges(threadStateChanges);
      return result;
    } catch (err) {
      // The source of a saved copy was deleted between the check and the
      // INSERT: the FK points nowhere, so the copy cannot be saved. The text
      // is saved only when the source existed at send time.
      if (isForeignKeyViolation(err, 'messages_saved_from_fk')) {
        return { ok: false, error: 'not_found' };
      }
      // The quoted target was physically deleted after the check (unlikely
      // under the conversation lock; e.g. a cascade): the quote cannot be
      // saved.
      if (isForeignKeyViolation(err, 'messages_reply_to_fk')) {
        return { ok: false, error: 'invalid_payload' };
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
      const result = await this.retryAnswer(
        this.db,
        existing,
        userId,
        payload.conversationId,
        null,
      );
      if (!result.ok) return result;
      return {
        ...result,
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
        messages: await this.withThreadSummaries(
          tx,
          conversationId,
          page,
          userId,
        ),
        hasMore: rows.length > SYNC_PAGE_SIZE,
        lastChangeSeq: conversation.lastSeq,
      };
    }, SNAPSHOT);
  }

  /**
   * Edits the author's live user message (KAN-148, KAN-154). Access,
   * authorship, kind and state are checked after the conversation row lock,
   * so concurrent edits and deletes are serialized in commit order. Takes the
   * next conversation number for `changeSeq`, keeps `seq`, `createdAt`,
   * `parentId`, `replyToMessageId` and `savedFrom`, and emits
   * `message:updated` after the commit. A read-only DM still allows the author
   * to edit their own message.
   *
   * Mentions are recalculated from the new text against stored rows in the
   * same transaction: mentioned users must be participants with access to the
   * conversation (a saved copy in a self chat keeps its stored mentions
   * without re-checking access and never notifies). Removed mentions
   * delete their notifications, new mentions create notifications, and both
   * emit `notification:changed` after commit (removed only to recipients who
   * still have access). A `reply` or `thread_reply` notification is kept
   * while the recipient is not mentioned; if the edit adds a mention for a
   * recipient who already has one, it is deleted with `removed` and `mention`
   * replaces it (`mention` > `reply` > `thread_reply`, one notification per
   * recipient and message). Removing a mention does not restore `reply` or
   * `thread_reply`: they are created only when the message is sent.
   */
  async edit(
    userId: string,
    conversationId: string,
    messageId: string,
    text: string,
  ): Promise<Message> {
    let notificationChanges: NotificationChange[] = [];
    const result = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        notificationChanges = [];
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

        const storedMentionIds = await this.loadMessageMentionIds(
          tx,
          messageId,
        );
        const storedMentionSet = new Set(storedMentionIds);
        // A saved copy in a self chat may keep its stored mentions without
        // access to the self chat (they came from the source conversation).
        // The savedFrom link is cleared when the source is deleted, but the
        // stored rows remain, so the exception uses stored rows rather than
        // savedFrom or tokens re-parsed from the text. New tokens are still
        // checked against the self chat, which only the owner can access.
        const preservedMentionIds =
          conversation.kind === 'self' && storedMentionIds.length > 0
            ? storedMentionSet
            : undefined;
        // Tokens already in the edited message without stored rows (legacy
        // messages or copies of legacy messages) must not block editing when
        // their user is unknown or inaccessible: they stay literal text
        // without mention rows, names or notifications. Accessible ones are
        // resolved as usual, and newly added tokens are always validated.
        const literalMentionIds = new Set(
          extractMentionUserIds(current.text).filter(
            (id) => !storedMentionSet.has(id),
          ),
        );
        const resolvedMentions = await this.resolveMentions(
          tx,
          conversationId,
          text,
          preservedMentionIds,
          literalMentionIds,
        );
        if (resolvedMentions === null) throw invalidMentionsError();
        const newMentionSet = new Set(resolvedMentions.map(({ id }) => id));
        const removedMentionIds = storedMentionIds.filter(
          (id) => !newMentionSet.has(id),
        );
        const addedMentionIds = resolvedMentions
          .map(({ id }) => id)
          .filter((id) => !storedMentionSet.has(id));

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

        if (removedMentionIds.length > 0) {
          await tx
            .delete(messageMentions)
            .where(
              and(
                eq(messageMentions.messageId, messageId),
                inArray(messageMentions.userId, removedMentionIds),
              ),
            );
        }
        if (addedMentionIds.length > 0) {
          await tx
            .insert(messageMentions)
            .values(
              addedMentionIds.map((mentionedUserId) => ({
                messageId,
                conversationId,
                userId: mentionedUserId,
              })),
            )
            .onConflictDoNothing();
        }

        if (conversation.kind !== 'self') {
          const removedRecipients = removedMentionIds.filter(
            (id) => id !== userId,
          );
          if (removedRecipients.length > 0) {
            const deletedNotifications = await tx
              .delete(notifications)
              .where(
                and(
                  eq(notifications.type, 'mention'),
                  eq(notifications.messageId, messageId),
                  inArray(notifications.recipientId, removedRecipients),
                ),
              )
              .returning({
                id: notifications.id,
                recipientId: notifications.recipientId,
              });
            if (deletedNotifications.length > 0) {
              // Do not signal a recipient who already lost access to the
              // conversation: their notification is hidden from GET, and a
              // later event must not reveal activity in a closed channel.
              const accessibleRecipients = await this.accessibleRecipients(
                tx,
                conversationId,
                deletedNotifications.map(
                  (notification) => notification.recipientId,
                ),
              );
              for (const notification of deletedNotifications) {
                if (!accessibleRecipients.has(notification.recipientId)) {
                  continue;
                }
                notificationChanges.push({
                  userId: notification.recipientId,
                  change: {
                    kind: 'removed',
                    type: 'mention',
                    notificationId: notification.id,
                    conversationId,
                    messageId,
                    rootMessageId: current.parentId,
                  },
                });
              }
            }
          }
          const addedRecipients = addedMentionIds.filter((id) => id !== userId);
          if (addedRecipients.length > 0) {
            // One notification per recipient and message (KAN-168): an added
            // mention supersedes an earlier reply or thread_reply for this
            // message. Removing the mention later does not restore them.
            const supersededNotifications = await tx
              .delete(notifications)
              .where(
                and(
                  eq(notifications.messageId, messageId),
                  inArray(notifications.recipientId, addedRecipients),
                  inArray(notifications.type, ['reply', 'thread_reply']),
                ),
              )
              .returning({
                id: notifications.id,
                recipientId: notifications.recipientId,
                type: notifications.type,
              });
            for (const notification of supersededNotifications) {
              if (notification.type === 'reply') {
                notificationChanges.push({
                  userId: notification.recipientId,
                  change: {
                    kind: 'removed',
                    type: 'reply',
                    notificationId: notification.id,
                    conversationId,
                    messageId,
                    rootMessageId: current.parentId,
                  },
                });
              } else if (
                notification.type === 'thread_reply' &&
                current.parentId !== null
              ) {
                notificationChanges.push({
                  userId: notification.recipientId,
                  change: {
                    kind: 'removed',
                    type: 'thread_reply',
                    notificationId: notification.id,
                    conversationId,
                    messageId,
                    rootMessageId: current.parentId,
                  },
                });
              }
            }
            const createdNotifications = await tx
              .insert(notifications)
              .values(
                addedRecipients.map((recipientId) => ({
                  recipientId,
                  type: 'mention' as const,
                  conversationId,
                  messageId,
                  actorId: userId,
                })),
              )
              .onConflictDoNothing()
              .returning({
                id: notifications.id,
                recipientId: notifications.recipientId,
              });
            for (const notification of createdNotifications) {
              notificationChanges.push({
                userId: notification.recipientId,
                change: {
                  kind: 'created',
                  type: 'mention',
                  notificationId: notification.id,
                  conversationId,
                  messageId,
                  rootMessageId: current.parentId,
                },
              });
            }
          }
        }

        const mentionList = toMentionList(resolvedMentions);
        const details = await this.withMessageDetails(
          tx,
          conversationId,
          [row],
          userId,
          new Map([[row.id, mentionList]]),
        );
        const threadStatesByUser = isThreadRootMessage(row)
          ? await this.loadRootThreadStatesByUser(tx, conversationId, row.id)
          : undefined;
        return {
          message:
            details.messages[0] ??
            toMessage(row, EMPTY_THREAD_SUMMARY, mentionList),
          conversationKind: conversation.kind,
          threadStatesByUser,
        };
      }),
    );
    this.emitUpdatedMessage(
      userId,
      result.conversationKind,
      result.message,
      result.threadStatesByUser,
    );
    this.emitNotificationChanges(notificationChanges);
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
   * transaction, as are reactions (KAN-151), mentions and their notification
   * rows (KAN-154), reply-quote notifications (KAN-168), pins (KAN-152,
   * emitting `message:unpinned` after `message:updated`), emitting
   * `notification:changed` with `removed` after commit; unread counters and
   * other message-linked data added later must be cleared here too. Soft
   * deletion does not clear quotes of other messages: they stay live and load
   * this row as a tombstone.
   */
  async remove(
    userId: string,
    conversationId: string,
    messageId: string,
  ): Promise<Message> {
    let notificationChanges: NotificationChange[] = [];
    let threadStateChanges: ThreadStateChange[] = [];
    const result = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        notificationChanges = [];
        threadStateChanges = [];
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
            message: await this.withThreadSummary(tx, current, userId, []),
            conversationKind: conversation.kind,
            unpinned: false,
            threadStatesByUser: isThreadRootMessage(current)
              ? await this.loadRootThreadStatesByUser(
                  tx,
                  conversationId,
                  current.id,
                )
              : undefined,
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
        await tx
          .delete(messageReactions)
          .where(eq(messageReactions.messageId, messageId));
        const removedPins = await tx
          .delete(messagePins)
          .where(
            and(
              eq(messagePins.conversationId, conversationId),
              eq(messagePins.messageId, messageId),
            ),
          )
          .returning({ messageId: messagePins.messageId });
        // Delete message-linked rows by message_id for every message: mention
        // and reply notifications point at the message itself (a reply-quote
        // notification is for the author of the quoted message), thread_reply
        // at a reply in a subscribed thread. Do not gate this on the current
        // text or columns: a physical delete of a quoted target clears
        // `reply_to_message_id` through the FK while its `reply` notification
        // still belongs to this message.
        await tx
          .delete(messageMentions)
          .where(eq(messageMentions.messageId, messageId));
        const removedNotifications = await tx
          .delete(notifications)
          .where(
            and(
              eq(notifications.messageId, messageId),
              inArray(notifications.type, ['mention', 'reply', 'thread_reply']),
            ),
          )
          .returning({
            id: notifications.id,
            recipientId: notifications.recipientId,
            type: notifications.type,
          });
        if (removedNotifications.length > 0) {
          // Recipients who lost access to the conversation get no removed
          // event: the notification is already hidden from them.
          const accessibleRecipients = await this.accessibleRecipients(
            tx,
            conversationId,
            removedNotifications.map(
              (notification) => notification.recipientId,
            ),
          );
          for (const notification of removedNotifications) {
            if (!accessibleRecipients.has(notification.recipientId)) continue;
            if (
              notification.type === 'mention' ||
              notification.type === 'reply'
            ) {
              notificationChanges.push({
                userId: notification.recipientId,
                change: {
                  kind: 'removed',
                  type: notification.type,
                  notificationId: notification.id,
                  conversationId,
                  messageId,
                  rootMessageId: current.parentId,
                },
              });
            } else if (
              notification.type === 'thread_reply' &&
              current.parentId !== null
            ) {
              notificationChanges.push({
                userId: notification.recipientId,
                change: {
                  kind: 'removed',
                  type: 'thread_reply',
                  notificationId: notification.id,
                  conversationId,
                  messageId,
                  rootMessageId: current.parentId,
                },
              });
            }
          }
        }

        // Deleting a reply may lower subscribers' thread unread counters:
        // notify every subscriber with access for whom this reply was unread.
        if (current.parentId !== null) {
          const rootId = current.parentId;
          const states = await this.loadRootThreadStatesByUser(
            tx,
            conversationId,
            rootId,
          );
          const unreadSubscriberIds = [...states]
            .filter(
              ([subscriberId, state]) =>
                subscriberId !== current.userId &&
                state.lastReadSeq !== null &&
                BigInt(current.seq) > BigInt(state.lastReadSeq),
            )
            .map(([subscriberId]) => subscriberId);
          if (unreadSubscriberIds.length > 0) {
            const accessible = await this.accessibleRecipients(
              tx,
              conversationId,
              unreadSubscriberIds,
            );
            for (const subscriberId of unreadSubscriberIds) {
              if (!accessible.has(subscriberId)) continue;
              const state = states.get(subscriberId);
              if (state === undefined) continue;
              threadStateChanges.push({
                userId: subscriberId,
                payload: {
                  conversationId,
                  rootMessageId: rootId,
                  ...state,
                },
              });
            }
          }
        }

        return {
          message: await this.withThreadSummary(tx, row, userId, []),
          conversationKind: conversation.kind,
          unpinned: removedPins.length > 0,
          threadStatesByUser: isThreadRootMessage(row)
            ? await this.loadRootThreadStatesByUser(tx, conversationId, row.id)
            : undefined,
        };
      }),
    );
    this.emitUpdatedMessage(
      userId,
      result.conversationKind,
      result.message,
      result.threadStatesByUser,
    );
    if (result.unpinned) {
      this.rooms.emitMessageUnpinned({ conversationId, messageId });
    }
    this.emitNotificationChanges(notificationChanges);
    this.emitThreadStateChanges(threadStateChanges);
    return result.message;
  }

  /**
   * The pinned messages of a conversation (KAN-152, ADR-0029), newest pin
   * first. Only live user and integration messages are returned; an
   * inaccessible conversation answers 404, a self chat `409 pins_not_supported`.
   */
  async findPinned(
    userId: string,
    conversationId: string,
  ): Promise<PinnedMessage[]> {
    return this.db.transaction(async (tx) => {
      const conversation = await findAccessibleConversation(
        tx,
        userId,
        conversationId,
      );
      if (!conversation) throw conversationNotFound();
      if (conversation.kind === 'self') throw pinsNotSupported();
      const rows = await tx
        .select({
          ...messageColumns,
          pinnedBy: messagePins.pinnedBy,
          pinnedAt: messagePins.pinnedAt,
        })
        .from(messagePins)
        .innerJoin(
          messages,
          and(
            eq(messages.conversationId, messagePins.conversationId),
            eq(messages.id, messagePins.messageId),
          ),
        )
        .where(
          and(
            eq(messagePins.conversationId, conversationId),
            isNull(messages.deletedAt),
            inArray(messages.kind, ['user', 'integration']),
          ),
        )
        .orderBy(desc(messagePins.pinnedAt), desc(messagePins.messageId));
      const messageList = await this.withThreadSummaries(
        tx,
        conversationId,
        rows,
        userId,
      );
      return rows.map((row, index) => ({
        message: messageList[index] ?? toMessage(row),
        pinnedBy: row.pinnedBy,
        pinnedAt: row.pinnedAt.toISOString(),
      }));
    }, SNAPSHOT);
  }

  /**
   * Pins a live user or integration message (KAN-152, ADR-0029). Any
   * participant with access may pin; a self chat is refused with
   * `409 pins_not_supported`, a system or deleted message with
   * `409 message_not_pinnable`, and more than MESSAGE_PIN_LIMIT pins with
   * `409 message_pin_limit`. Repeating an existing pin is idempotent: it
   * keeps `pinnedBy`, `pinnedAt` and `changeSeq` and re-emits
   * `message:pinned`. A new pin takes the next `changeSeq` of the message in
   * the same transaction as the conversation counter and emits
   * `message:pinned` after commit to the conversation room.
   */
  async pin(
    userId: string,
    conversationId: string,
    messageId: string,
  ): Promise<Message> {
    const result = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const conversation = await lockedConversationForPin(
          tx,
          userId,
          conversationId,
        );
        if (conversation.kind === 'self') throw pinsNotSupported();
        const current = await this.findMessageInConversation(
          tx,
          conversationId,
          messageId,
        );
        if (!current) throw messageNotFound();
        if (!isPinnableMessage(current)) throw messageNotPinnable();

        const [existing] = await tx
          .select({
            pinnedBy: messagePins.pinnedBy,
            pinnedAt: messagePins.pinnedAt,
          })
          .from(messagePins)
          .where(
            and(
              eq(messagePins.conversationId, conversationId),
              eq(messagePins.messageId, messageId),
            ),
          );
        let pin = existing;
        let changed = false;
        if (!pin) {
          const [{ count }] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(messagePins)
            .innerJoin(
              messages,
              and(
                eq(messages.conversationId, messagePins.conversationId),
                eq(messages.id, messagePins.messageId),
              ),
            )
            .where(
              and(
                eq(messagePins.conversationId, conversationId),
                isNull(messages.deletedAt),
                inArray(messages.kind, ['user', 'integration']),
              ),
            );
          if (Number(count) >= MESSAGE_PIN_LIMIT) throw messagePinLimit();
          const [inserted] = await tx
            .insert(messagePins)
            .values({
              messageId,
              conversationId,
              pinnedBy: userId,
            })
            .returning({
              pinnedBy: messagePins.pinnedBy,
              pinnedAt: messagePins.pinnedAt,
            });
          if (!inserted) throw messageNotFound();
          pin = inserted;
          changed = true;
        }

        let row = current;
        if (changed) {
          const [{ lastSeq }] = await tx
            .update(conversations)
            .set({ lastSeq: sql`${conversations.lastSeq} + 1` })
            .where(eq(conversations.id, conversationId))
            .returning({ lastSeq: conversations.lastSeq });
          const [updatedRow] = await tx
            .update(messages)
            .set({ changeSeq: lastSeq })
            .where(
              and(
                eq(messages.id, messageId),
                eq(messages.conversationId, conversationId),
              ),
            )
            .returning(messageColumns);
          if (!updatedRow) throw messageNotFound();
          row = updatedRow;
        }

        const details = await this.withMessageDetails(
          tx,
          conversationId,
          [row],
          userId,
        );
        return {
          message: details.messages[0] ?? toMessage(row),
          pinnedBy: pin.pinnedBy,
          pinnedAt: pin.pinnedAt,
        };
      }),
    );
    this.rooms.emitMessagePinned({
      conversationId,
      messageId,
      pinnedBy: result.pinnedBy,
      pinnedAt: result.pinnedAt.toISOString(),
    });
    return result.message;
  }

  /**
   * Removes a pin from a live user or integration message (KAN-152,
   * ADR-0029). Repeating an absent pin is idempotent: nothing is written,
   * `changeSeq` stays, the current message is returned and `message:unpinned`
   * is emitted again. A real removal takes the next `changeSeq` of the
   * message in the same transaction as the conversation counter.
   */
  async unpin(
    userId: string,
    conversationId: string,
    messageId: string,
  ): Promise<Message> {
    const result = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const conversation = await lockedConversationForPin(
          tx,
          userId,
          conversationId,
        );
        if (conversation.kind === 'self') throw pinsNotSupported();
        const current = await this.findMessageInConversation(
          tx,
          conversationId,
          messageId,
        );
        if (!current) throw messageNotFound();
        if (!isPinnableMessage(current)) throw messageNotPinnable();

        const removed = await tx
          .delete(messagePins)
          .where(
            and(
              eq(messagePins.conversationId, conversationId),
              eq(messagePins.messageId, messageId),
            ),
          )
          .returning({ messageId: messagePins.messageId });

        let row = current;
        if (removed.length > 0) {
          const [{ lastSeq }] = await tx
            .update(conversations)
            .set({ lastSeq: sql`${conversations.lastSeq} + 1` })
            .where(eq(conversations.id, conversationId))
            .returning({ lastSeq: conversations.lastSeq });
          const [updatedRow] = await tx
            .update(messages)
            .set({ changeSeq: lastSeq })
            .where(
              and(
                eq(messages.id, messageId),
                eq(messages.conversationId, conversationId),
              ),
            )
            .returning(messageColumns);
          if (!updatedRow) throw messageNotFound();
          row = updatedRow;
        }

        const details = await this.withMessageDetails(
          tx,
          conversationId,
          [row],
          userId,
        );
        return details.messages[0] ?? toMessage(row);
      }),
    );
    this.rooms.emitMessageUnpinned({ conversationId, messageId });
    return result;
  }

  /**
   * Adds the current user's reaction to a live user message (KAN-151,
   * ADR-0028, ADR-0034). Idempotent: repeating an existing reaction changes
   * nothing, keeps `changeSeq` and re-emits the current message. Access,
   * message kind and deletion state are checked under the conversation row
   * lock so that a concurrent edit, delete or reaction gets consecutive `changeSeq`
   * numbers. `seq`, `text` and `editedAt` stay; only `reactions` and
   * `changeSeq` move.
   */
  async addReaction(
    userId: string,
    conversationId: string,
    messageId: string,
    emoji: MessageReactionEmoji,
  ): Promise<Message> {
    return this.mutateReaction(userId, conversationId, messageId, emoji, 'add');
  }

  /**
   * Removes the current user's own reaction from a live user message
   * (KAN-151, ADR-0028, ADR-0034). Idempotent: if the user has no such
   * reaction (even when other users have the same emoji), nothing changes,
   * `changeSeq` stays and the current message is re-emitted. Another user's
   * reaction can never be deleted because the row is matched by `userId`.
   */
  async removeReaction(
    userId: string,
    conversationId: string,
    messageId: string,
    emoji: MessageReactionEmoji,
  ): Promise<Message> {
    return this.mutateReaction(
      userId,
      conversationId,
      messageId,
      emoji,
      'remove',
    );
  }

  private async mutateReaction(
    userId: string,
    conversationId: string,
    messageId: string,
    emoji: MessageReactionEmoji,
    mode: 'add' | 'remove',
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
        if (current.kind !== 'user' || current.deletedAt !== null) {
          throw messageNotReactable();
        }

        let changed: boolean;
        if (mode === 'add') {
          const inserted = await tx
            .insert(messageReactions)
            .values({ messageId, conversationId, userId, emoji })
            .onConflictDoNothing()
            .returning({ messageId: messageReactions.messageId });
          changed = inserted.length > 0;
        } else {
          const deleted = await tx
            .delete(messageReactions)
            .where(
              and(
                eq(messageReactions.messageId, messageId),
                eq(messageReactions.userId, userId),
                eq(messageReactions.emoji, emoji),
              ),
            )
            .returning({ messageId: messageReactions.messageId });
          changed = deleted.length > 0;
        }

        let row = current;
        if (changed) {
          const [{ lastSeq }] = await tx
            .update(conversations)
            .set({ lastSeq: sql`${conversations.lastSeq} + 1` })
            .where(eq(conversations.id, conversationId))
            .returning({ lastSeq: conversations.lastSeq });
          const [updatedRow] = await tx
            .update(messages)
            .set({ changeSeq: lastSeq })
            .where(
              and(
                eq(messages.id, messageId),
                eq(messages.conversationId, conversationId),
              ),
            )
            .returning(messageColumns);
          if (!updatedRow) throw messageNotFound();
          row = updatedRow;
        }

        const details = await this.withMessageDetails(
          tx,
          conversationId,
          [row],
          userId,
        );
        const threadStatesByUser = isThreadRootMessage(row)
          ? await this.loadRootThreadStatesByUser(tx, conversationId, row.id)
          : undefined;
        return {
          message: details.messages[0] ?? toMessage(row),
          conversationKind: conversation.kind,
          threadStatesByUser,
        };
      }),
    );
    this.emitUpdatedMessage(
      userId,
      result.conversationKind,
      result.message,
      result.threadStatesByUser,
    );
    return result.message;
  }

  /**
   * Whether the user may announce typing in the conversation (KAN-142,
   * KAN-157): the same rules as sending a message — the user is in the
   * conversation and still in its workspace, and a DM is not read-only
   * because the other person left the workspace. When `parentId` is set, it
   * must be a live root user or integration message of the same conversation
   * (the same rule as a reply in `message:send`). Read-only: no lock and no
   * writes. Throws only when the database fails.
   */
  async checkTypingAccess(
    userId: string,
    conversationId: string,
    parentId: string | null = null,
  ): Promise<boolean> {
    const conversation = await findAccessibleConversation(
      this.db,
      userId,
      conversationId,
    );
    if (!conversation) return false;
    if (!(await this.canWriteConversation(this.db, conversation, userId))) {
      return false;
    }
    if (parentId === null) return true;
    const [root] = await this.db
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
    return root !== undefined;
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
        // System messages are never thread replies or quotes (KAN-123,
        // KAN-168).
        parentId: null,
        replyToMessageId: null,
        createdAt: lastMessageAt ?? undefined,
      })
      .returning(messageColumns);
    return toMessage(row);
  }

  /**
   * Writes a GitHub integration message inside the caller's transaction
   * (KAN-140, ADR-0027): no author, optional thread root. Returns the saved
   * message and the reply side effects (KAN-158: `thread_reply` notifications
   * for subscribers, `thread:state_updated` events); the caller broadcasts
   * the message and emits the changes after commit.
   */
  async addIntegrationMessage(
    tx: Transaction,
    conversationId: string,
    text: string,
    parentId?: string,
  ): Promise<IntegrationMessageResult> {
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
        replyToMessageId: null,
        createdAt: updated.lastMessageAt ?? undefined,
      })
      .returning(messageColumns);
    const notificationChanges: NotificationChange[] = [];
    const threadStateChanges: ThreadStateChange[] = [];
    if (parentId !== undefined) {
      await this.notifyReplySubscribers(
        tx,
        {
          conversationId,
          messageId: row.id,
          parentId,
          authorUserId: null,
          notifiedRecipientIds: new Set(),
        },
        notificationChanges,
        threadStateChanges,
      );
    }
    return {
      message: toMessage(row),
      notificationChanges,
      threadStateChanges,
    };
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
        messages: await this.withThreadSummaries(
          tx,
          conversationId,
          page,
          userId,
        ),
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
        // A reply has no thread of its own: the empty summary (0, null, [])
        // stays, while mentions are loaded for the page.
        messages: await this.withThreadSummaries(
          tx,
          conversationId,
          rows.slice(0, limit).reverse(),
          userId,
        ),
        hasMore: rows.length > limit,
        lastChangeSeq: conversation.lastSeq,
      };
    }, SNAPSHOT);
  }

  /**
   * Subscribes the current user to a root user or integration message's
   * thread (KAN-158, ADR-0031). The subscription starts with the
   * conversation's current `last_seq`, read under the conversation row lock,
   * so old replies are read and a concurrent reply is not lost. Repeating an
   * existing subscription keeps `lastReadSeq`. Emits `thread:state_updated`
   * to the user's room after commit.
   */
  async subscribeThread(
    userId: string,
    conversationId: string,
    messageId: string,
  ): Promise<ThreadState> {
    const state = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const conversation = await findAccessibleConversation(
          tx,
          userId,
          conversationId,
          { lock: true },
        );
        if (!conversation) throw conversationNotFound();
        await this.requireThreadRoot(tx, conversationId, messageId);
        const [existing] = await tx
          .select({ lastReadSeq: threadSubscriptions.lastReadSeq })
          .from(threadSubscriptions)
          .where(
            and(
              eq(threadSubscriptions.rootMessageId, messageId),
              eq(threadSubscriptions.userId, userId),
            ),
          );
        if (existing) {
          const unreadCount = await this.countThreadUnread(
            tx,
            conversationId,
            messageId,
            userId,
            existing.lastReadSeq,
          );
          return {
            subscribed: true,
            lastReadSeq: existing.lastReadSeq,
            unreadCount,
          };
        }
        await tx
          .insert(threadSubscriptions)
          .values({
            conversationId,
            rootMessageId: messageId,
            userId,
            lastReadSeq: conversation.lastSeq,
          })
          .onConflictDoNothing();
        return {
          subscribed: true,
          lastReadSeq: conversation.lastSeq,
          unreadCount: 0,
        };
      }),
    );
    this.rooms.emitThreadStateUpdated(userId, {
      conversationId,
      rootMessageId: messageId,
      ...state,
    });
    return state;
  }

  /**
   * Removes the current user's thread subscription (KAN-158, ADR-0031).
   * Later replies create no `thread_reply` notifications for the user;
   * existing notifications stay. Repeating is idempotent. Emits
   * `thread:state_updated` after commit.
   */
  async unsubscribeThread(
    userId: string,
    conversationId: string,
    messageId: string,
  ): Promise<ThreadState> {
    await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const conversation = await findAccessibleConversation(
          tx,
          userId,
          conversationId,
          { lock: true },
        );
        if (!conversation) throw conversationNotFound();
        await this.requireThreadRoot(tx, conversationId, messageId);
        await tx
          .delete(threadSubscriptions)
          .where(
            and(
              eq(threadSubscriptions.rootMessageId, messageId),
              eq(threadSubscriptions.userId, userId),
            ),
          );
      }),
    );
    const state: ThreadState = {
      subscribed: false,
      lastReadSeq: null,
      unreadCount: 0,
    };
    this.rooms.emitThreadStateUpdated(userId, {
      conversationId,
      rootMessageId: messageId,
      ...state,
    });
    return state;
  }

  /**
   * Marks a subscribed thread read up to `lastReadSeq` (KAN-158, ADR-0031).
   * The value is clamped to the conversation's current `last_seq` and never
   * lowers the stored mark; without a subscription nothing is written and the
   * state has `subscribed: false`. Emits `thread:state_updated` after commit.
   */
  async markThreadRead(
    userId: string,
    conversationId: string,
    messageId: string,
    lastReadSeq: string,
  ): Promise<ThreadState> {
    const state = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const conversation = await findAccessibleConversation(
          tx,
          userId,
          conversationId,
          { lock: true },
        );
        if (!conversation) throw conversationNotFound();
        await this.requireThreadRoot(tx, conversationId, messageId);
        const [subscription] = await tx
          .select({ lastReadSeq: threadSubscriptions.lastReadSeq })
          .from(threadSubscriptions)
          .where(
            and(
              eq(threadSubscriptions.rootMessageId, messageId),
              eq(threadSubscriptions.userId, userId),
            ),
          );
        if (!subscription) {
          return {
            subscribed: false,
            lastReadSeq: null,
            unreadCount: 0,
          };
        }
        const requested = BigInt(lastReadSeq);
        const clamped =
          requested > BigInt(conversation.lastSeq)
            ? BigInt(conversation.lastSeq)
            : requested;
        const next =
          clamped > BigInt(subscription.lastReadSeq)
            ? clamped.toString()
            : subscription.lastReadSeq;
        if (next !== subscription.lastReadSeq) {
          await tx
            .update(threadSubscriptions)
            .set({ lastReadSeq: next })
            .where(
              and(
                eq(threadSubscriptions.rootMessageId, messageId),
                eq(threadSubscriptions.userId, userId),
              ),
            );
        }
        const unreadCount = await this.countThreadUnread(
          tx,
          conversationId,
          messageId,
          userId,
          next,
        );
        return { subscribed: true, lastReadSeq: next, unreadCount };
      }),
    );
    this.rooms.emitThreadStateUpdated(userId, {
      conversationId,
      rootMessageId: messageId,
      ...state,
    });
    return state;
  }

  private async requireThreadRoot(
    db: Database | Transaction,
    conversationId: string,
    messageId: string,
  ): Promise<void> {
    const [root] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.conversationId, conversationId),
          inArray(messages.kind, ['user', 'integration']),
          isNull(messages.parentId),
        ),
      )
      .limit(1);
    if (!root) throw messageNotFound();
  }

  private async countThreadUnread(
    db: Database | Transaction,
    conversationId: string,
    rootId: string,
    userId: string,
    lastReadSeq: string,
  ): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.parentId, rootId),
          isNull(messages.deletedAt),
          inArray(messages.kind, ['user', 'integration']),
          sql`${messages.seq} > ${lastReadSeq}`,
          sql`${messages.userId} is distinct from ${userId}::uuid`,
        ),
      );
    return Number(row?.count ?? 0);
  }

  /**
   * Thread states of all subscribers of one root, keyed by user id, with
   * unread counts computed in one batched query. Used for per-socket
   * personalization of `message:new`/`message:updated` and for
   * `thread:state_updated` after a reply changes.
   */
  private async loadRootThreadStatesByUser(
    db: Database | Transaction,
    conversationId: string,
    rootId: string,
  ): Promise<Map<string, ThreadState>> {
    const rows = await db
      .select({
        userId: threadSubscriptions.userId,
        lastReadSeq: threadSubscriptions.lastReadSeq,
        unreadCount: sql<number>`count(${messages.id})::int`,
      })
      .from(threadSubscriptions)
      .leftJoin(
        messages,
        and(
          eq(messages.conversationId, threadSubscriptions.conversationId),
          eq(messages.parentId, threadSubscriptions.rootMessageId),
          isNull(messages.deletedAt),
          inArray(messages.kind, ['user', 'integration']),
          sql`${messages.seq} > ${threadSubscriptions.lastReadSeq}`,
          sql`${messages.userId} is distinct from ${threadSubscriptions.userId}`,
        ),
      )
      .where(
        and(
          eq(threadSubscriptions.conversationId, conversationId),
          eq(threadSubscriptions.rootMessageId, rootId),
        ),
      )
      .groupBy(threadSubscriptions.userId, threadSubscriptions.lastReadSeq);
    return new Map(
      rows.map((row) => [
        row.userId,
        {
          subscribed: true,
          lastReadSeq: row.lastReadSeq,
          unreadCount: Number(row.unreadCount),
        },
      ]),
    );
  }

  /**
   * Reply side effects for thread subscribers with access (KAN-158): a
   * `thread_reply` notification for each subscriber except the author (a user
   * reply; `authorUserId` is `null` for an integration reply) and anyone
   * already notified about this message (`notifiedRecipientIds`: mentioned
   * users and the quoted author who got `reply`, KAN-168), plus
   * `thread:state_updated` for every accessible subscriber whose unread count
   * grew. The caller emits the collected changes after commit.
   */
  private async notifyReplySubscribers(
    tx: Transaction,
    {
      conversationId,
      messageId,
      parentId,
      authorUserId,
      notifiedRecipientIds,
    }: {
      conversationId: string;
      messageId: string;
      parentId: string;
      authorUserId: string | null;
      notifiedRecipientIds: ReadonlySet<string>;
    },
    notificationChanges: NotificationChange[],
    threadStateChanges: ThreadStateChange[],
  ): Promise<void> {
    const states = await this.loadRootThreadStatesByUser(
      tx,
      conversationId,
      parentId,
    );
    if (states.size === 0) return;
    const subscriberIds = [...states.keys()];
    const accessible = await this.accessibleRecipients(
      tx,
      conversationId,
      subscriberIds,
    );
    const replyRecipients = subscriberIds.filter(
      (subscriberId) =>
        subscriberId !== authorUserId &&
        accessible.has(subscriberId) &&
        !notifiedRecipientIds.has(subscriberId),
    );
    if (replyRecipients.length > 0) {
      const createdNotifications = await tx
        .insert(notifications)
        .values(
          replyRecipients.map((recipientId) => ({
            recipientId,
            type: 'thread_reply' as const,
            conversationId,
            messageId,
            actorId: authorUserId,
          })),
        )
        .onConflictDoNothing()
        .returning({
          id: notifications.id,
          recipientId: notifications.recipientId,
        });
      for (const notification of createdNotifications) {
        notificationChanges.push({
          userId: notification.recipientId,
          change: {
            kind: 'created',
            type: 'thread_reply',
            notificationId: notification.id,
            conversationId,
            messageId,
            rootMessageId: parentId,
          },
        });
      }
    }
    for (const subscriberId of subscriberIds) {
      if (subscriberId === authorUserId || !accessible.has(subscriberId))
        continue;
      const state = states.get(subscriberId);
      if (state === undefined) continue;
      threadStateChanges.push({
        userId: subscriberId,
        payload: {
          conversationId,
          rootMessageId: parentId,
          ...state,
        },
      });
    }
  }

  /**
   * Thread states of one viewer for a page of roots, keyed by root message
   * id: one batched query; roots without a subscription are absent and use
   * `false`/`0`.
   */
  private async loadThreadStatesForViewer(
    db: Database | Transaction,
    conversationId: string,
    viewerId: string,
    rootIds: readonly string[],
  ): Promise<Map<string, ThreadState>> {
    if (rootIds.length === 0) return new Map();
    const rows = await db
      .select({
        rootMessageId: threadSubscriptions.rootMessageId,
        lastReadSeq: threadSubscriptions.lastReadSeq,
        unreadCount: sql<number>`count(${messages.id})::int`,
      })
      .from(threadSubscriptions)
      .leftJoin(
        messages,
        and(
          eq(messages.conversationId, threadSubscriptions.conversationId),
          eq(messages.parentId, threadSubscriptions.rootMessageId),
          isNull(messages.deletedAt),
          inArray(messages.kind, ['user', 'integration']),
          sql`${messages.seq} > ${threadSubscriptions.lastReadSeq}`,
          sql`${messages.userId} is distinct from ${threadSubscriptions.userId}`,
        ),
      )
      .where(
        and(
          eq(threadSubscriptions.conversationId, conversationId),
          eq(threadSubscriptions.userId, viewerId),
          inArray(threadSubscriptions.rootMessageId, rootIds),
        ),
      )
      .groupBy(
        threadSubscriptions.rootMessageId,
        threadSubscriptions.lastReadSeq,
      );
    return new Map(
      rows.map((row) => [
        row.rootMessageId,
        {
          subscribed: true,
          lastReadSeq: row.lastReadSeq,
          unreadCount: Number(row.unreadCount),
        },
      ]),
    );
  }

  private async sendInTransaction(
    tx: Transaction,
    userId: string,
    {
      conversationId,
      clientId,
      text,
      savedFrom,
      parentId,
      replyToMessageId,
    }: SendMessagePayload,
    notificationChanges: NotificationChange[],
    threadStateChanges: ThreadStateChange[],
  ): Promise<SendMessageResult> {
    // Saving a copy is allowed only in the personal self chat (KAN-108). The
    // source message is checked and locked FOR SHARE (blocking physical and
    // soft deletion) before the self chat row: deleting the source clears
    // existing copies and its trigger updates the copy conversation's
    // counter, so locking the self chat first would let a deletion and a copy
    // send wait for each other. The stored columns stay generic, so
    // forwarding can allow other target kinds later.
    let savedText: string | undefined;
    let savedMentions: ResolvedMention[] | undefined;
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
      savedMentions = await this.loadStoredMentions(
        tx,
        sourceMessage.id,
        sourceMessage.text,
      );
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
    // It returns the saved message with its own parentId and quote, even if
    // the retry passes other values.
    const existing = await this.findByClientId(tx, userId, clientId);
    if (existing) {
      return this.retryAnswer(
        tx,
        existing,
        userId,
        conversationId,
        conversation.kind,
      );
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

    // A reply-quote (KAN-168, ADR-0035): the target is a live user or
    // integration message of this conversation (a root or a thread reply).
    // Independent of parentId and checked before taking the next seq; unlike
    // parentId, a quoted message may be a thread reply.
    let replyTarget: ReplyTargetRow | undefined;
    if (replyToMessageId !== undefined) {
      const [target] = await tx
        .select({
          id: messages.id,
          userId: messages.userId,
          kind: messages.kind,
          text: messages.text,
          deletedAt: messages.deletedAt,
        })
        .from(messages)
        .where(
          and(
            eq(messages.id, replyToMessageId),
            eq(messages.conversationId, conversationId),
            isNull(messages.deletedAt),
            inArray(messages.kind, ['user', 'integration']),
          ),
        )
        .limit(1);
      if (
        !target ||
        (target.kind !== 'user' && target.kind !== 'integration')
      ) {
        return { ok: false, error: 'invalid_payload' };
      }
      replyTarget = { ...target, kind: target.kind };
    }

    // A direct conversation is read-only once the other person has left the
    // workspace (ADR-0019). Checked before mentions: a mention of the removed
    // participant must still answer read_only, not invalid_payload.
    if (!(await this.canWriteConversation(tx, conversation, userId))) {
      return { ok: false, error: 'read_only' };
    }

    // Mentions (KAN-154): only participants with access to this conversation
    // may be mentioned. A saved copy takes the source message's stored mention
    // rows, not tokens re-parsed from its text (legacy messages without rows
    // keep mentions []), without re-checking access and without notifying
    // anyone. A rejected mention leaves the conversation counter untouched.
    const messageText = savedText ?? text;
    const resolvedMentions =
      savedMentions ??
      (await this.resolveMentions(tx, conversationId, messageText));
    if (resolvedMentions === null) {
      return { ok: false, error: 'invalid_payload' };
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
        text: messageText,
        savedFromConversationId: savedFrom?.conversationId ?? null,
        savedFromMessageId: savedFrom?.messageId ?? null,
        parentId: parentId ?? null,
        replyToMessageId: replyToMessageId ?? null,
        // Set just above, so never null here.
        createdAt: lastMessageAt ?? undefined,
      })
      .returning(messageColumns);

    if (resolvedMentions.length > 0) {
      await tx
        .insert(messageMentions)
        .values(
          resolvedMentions.map(({ id: mentionedUserId }) => ({
            messageId: row.id,
            conversationId,
            userId: mentionedUserId,
          })),
        )
        .onConflictDoNothing();
    }
    const mentionRecipientIds =
      savedFrom === undefined
        ? new Set(
            resolvedMentions.map(({ id }) => id).filter((id) => id !== userId),
          )
        : new Set<string>();
    if (mentionRecipientIds.size > 0) {
      const recipients = [...mentionRecipientIds];
      const createdNotifications = await tx
        .insert(notifications)
        .values(
          recipients.map((recipientId) => ({
            recipientId,
            type: 'mention' as const,
            conversationId,
            messageId: row.id,
            actorId: userId,
          })),
        )
        .onConflictDoNothing()
        .returning({
          id: notifications.id,
          recipientId: notifications.recipientId,
        });
      for (const notification of createdNotifications) {
        notificationChanges.push({
          userId: notification.recipientId,
          change: {
            kind: 'created',
            type: 'mention',
            notificationId: notification.id,
            conversationId,
            messageId: row.id,
            rootMessageId: row.parentId,
          },
        });
      }
    }

    // Reply notification (KAN-168, ADR-0035): the author of the quoted
    // message gets `reply` unless they are the sender or already get
    // `mention` for this message (mention > reply > thread_reply). A target
    // without an author (integration) or one who lost access gets nothing.
    const replyRecipientIds = new Set<string>();
    if (
      replyTarget !== undefined &&
      replyTarget.userId !== null &&
      replyTarget.userId !== userId &&
      !mentionRecipientIds.has(replyTarget.userId)
    ) {
      const recipientId = replyTarget.userId;
      const accessible = await this.accessibleRecipients(tx, conversationId, [
        recipientId,
      ]);
      if (accessible.has(recipientId)) {
        const [notification] = await tx
          .insert(notifications)
          .values({
            recipientId,
            type: 'reply' as const,
            conversationId,
            messageId: row.id,
            actorId: userId,
          })
          .onConflictDoNothing()
          .returning({
            id: notifications.id,
            recipientId: notifications.recipientId,
          });
        if (notification) {
          replyRecipientIds.add(notification.recipientId);
          notificationChanges.push({
            userId: notification.recipientId,
            change: {
              kind: 'created',
              type: 'reply',
              notificationId: notification.id,
              conversationId,
              messageId: row.id,
              rootMessageId: row.parentId,
            },
          });
        }
      }
    }

    if (parentId !== undefined) {
      await this.notifyReplySubscribers(
        tx,
        {
          conversationId,
          messageId: row.id,
          parentId,
          authorUserId: userId,
          notifiedRecipientIds: new Set([
            ...mentionRecipientIds,
            ...replyRecipientIds,
          ]),
        },
        notificationChanges,
        threadStateChanges,
      );
    }

    return {
      ok: true,
      message: toMessage(
        row,
        EMPTY_THREAD_SUMMARY,
        toMentionList(resolvedMentions),
        [],
        undefined,
        replyTarget !== undefined ? toReplyTo(replyTarget) : null,
      ),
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
      ? this.retryAnswer(tx, existing, userId, conversationId, target.kind)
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

  /**
   * A saved message by author and clientId, without its thread summary: a
   * retry with another conversation returns invalid_payload, so the caller
   * checks the conversation before summarizing a root.
   */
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
    userId: string,
    conversationId: string,
    conversationKind: ConversationKind | null,
  ): Promise<SendMessageResult> {
    if (existing.conversationId !== conversationId) {
      return { ok: false, error: 'invalid_payload' };
    }
    const details = await this.withMessageDetails(
      db,
      existing.conversationId,
      [existing],
      userId,
    );
    const message = details.messages[0] ?? toMessage(existing);
    const threadStatesByUser = isThreadRootMessage(existing)
      ? await this.loadRootThreadStatesByUser(
          db,
          existing.conversationId,
          existing.id,
        )
      : undefined;
    return {
      ok: true,
      message,
      conversationKind,
      ...(threadStatesByUser !== undefined && threadStatesByUser.size > 0
        ? { threadStatesByUser }
        : {}),
    };
  }

  /**
   * Sends `message:updated` after an edit, delete or reaction change. The
   * message (including reactions with their user ids) is the same for every
   * recipient; only viewer-dependent thread fields need per-socket delivery
   * when a root has subscribers (KAN-158). Otherwise the plain broadcast is
   * enough.
   */
  private emitUpdatedMessage(
    userId: string,
    conversationKind: ConversationKind,
    message: Message,
    threadStatesByUser?: ReadonlyMap<string, ThreadState>,
  ): void {
    const selfUserId = conversationKind === 'self' ? userId : undefined;
    const threadStates =
      threadStatesByUser !== undefined && threadStatesByUser.size > 0
        ? threadStatesByUser
        : undefined;
    if (threadStates === undefined) {
      this.rooms.emitUpdatedMessage(message, selfUserId);
      return;
    }
    this.rooms.emitUpdatedMessage(message, selfUserId, threadStates);
  }

  private emitNotificationChanges(
    changes: readonly NotificationChange[],
  ): void {
    for (const { userId, change } of changes) {
      this.rooms.emitNotificationChanged(userId, change);
    }
  }

  private emitThreadStateChanges(changes: readonly ThreadStateChange[]): void {
    for (const { userId, payload } of changes) {
      this.rooms.emitThreadStateUpdated(userId, payload);
    }
  }

  /**
   * Resolves `<@userId>` tokens to users with current names in text order.
   * Every mentioned user must exist and be able to read the conversation now
   * (the same rule as conversation-access.ts), except ids in `preservedIds`:
   * stored mentions of a saved copy in a self chat stay without re-checking
   * conversation access (only existing users are kept). Ids in `literalIds`
   * that are not accessible are left as literal text without becoming
   * mentions. `null` means at least one token names an unknown or inaccessible
   * user and is not an allowed literal token.
   */
  private async resolveMentions(
    db: Database | Transaction,
    conversationId: string,
    text: string,
    preservedIds?: ReadonlySet<string>,
    literalIds?: ReadonlySet<string>,
  ): Promise<ResolvedMention[] | null> {
    const ids = extractMentionUserIds(text);
    if (ids.length === 0) return [];
    const accessibleIds = ids.filter((id) => !preservedIds?.has(id));
    const found = await findAccessibleUsers(db, conversationId, accessibleIds);
    const preservedInText = ids.filter((id) => preservedIds?.has(id));
    if (preservedInText.length > 0) {
      found.push(
        ...(await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, preservedInText))),
      );
    }
    const byId = new Map(found.map((user) => [user.id, user]));
    const resolved: ResolvedMention[] = [];
    for (const id of ids) {
      const user = byId.get(id);
      if (!user) {
        if (preservedIds?.has(id) || literalIds?.has(id)) continue;
        return null;
      }
      resolved.push(user);
    }
    return resolved;
  }

  /** Among `recipientIds`, those who may still read the conversation. */
  private async accessibleRecipients(
    db: Database | Transaction,
    conversationId: string,
    recipientIds: readonly string[],
  ): Promise<Set<string>> {
    const found = await findAccessibleUsers(db, conversationId, [
      ...new Set(recipientIds),
    ]);
    return new Set(found.map((user) => user.id));
  }

  /** Stored mention ids of one message, the source of truth for edit diffs. */
  private async loadMessageMentionIds(
    db: Database | Transaction,
    messageId: string,
  ): Promise<string[]> {
    const rows = await db
      .select({ userId: messageMentions.userId })
      .from(messageMentions)
      .where(eq(messageMentions.messageId, messageId));
    return rows.map((row) => row.userId);
  }

  /**
   * Stored mentions of one message with current display names, in the same
   * order as loadMentions(). Used for saved copies: the source's rows are the
   * source of truth, not tokens parsed from its text.
   */
  private async loadStoredMentions(
    db: Database | Transaction,
    messageId: string,
    text: string,
  ): Promise<ResolvedMention[]> {
    const rows = await db
      .select({ userId: messageMentions.userId, name: users.name })
      .from(messageMentions)
      .innerJoin(users, eq(users.id, messageMentions.userId))
      .where(eq(messageMentions.messageId, messageId));
    const names = new Map(rows.map((row) => [row.userId, row.name]));
    const mentions: ResolvedMention[] = [];
    for (const id of orderedMentionIds(text, names)) {
      const name = names.get(id);
      if (name !== undefined) mentions.push({ id, name });
    }
    return mentions;
  }

  /**
   * Current mentions of a page of messages, keyed by message id: one batched
   * query to message_mentions and users for the whole page, in the caller's
   * snapshot. Messages without mention tokens are skipped without a query;
   * tokens are ordered as in the message text (code spans and blocks skipped).
   */
  private async loadMentions(
    db: Database | Transaction,
    rows: readonly MessageRow[],
  ): Promise<Map<string, MessageMention[]>> {
    const result = new Map<string, MessageMention[]>();
    const candidates = rows.filter(
      (row) =>
        row.kind === 'user' &&
        row.deletedAt === null &&
        extractMentionUserIds(row.text).length > 0,
    );
    if (candidates.length === 0) return result;
    const mentionRows = await db
      .select({
        messageId: messageMentions.messageId,
        userId: messageMentions.userId,
        name: users.name,
      })
      .from(messageMentions)
      .innerJoin(users, eq(users.id, messageMentions.userId))
      .where(
        inArray(
          messageMentions.messageId,
          candidates.map((row) => row.id),
        ),
      );
    const namesByMessage = new Map<string, Map<string, string>>();
    for (const row of mentionRows) {
      const names =
        namesByMessage.get(row.messageId) ?? new Map<string, string>();
      names.set(row.userId, row.name);
      namesByMessage.set(row.messageId, names);
    }
    for (const row of candidates) {
      const names = namesByMessage.get(row.id);
      if (!names || names.size === 0) continue;
      const list: MessageMention[] = [];
      for (const id of orderedMentionIds(row.text, names)) {
        const name = names.get(id);
        if (name !== undefined) list.push({ userId: id, name });
      }
      result.set(row.id, list);
    }
    return result;
  }

  /**
   * Current reactions of a page of live user messages, keyed by message id:
   * one batched query to `message_reactions` in the caller's snapshot, ordered
   * by reaction creation time then user id so each `userIds` list is
   * deterministic (KAN-170). System, integration and deleted messages are
   * skipped: they never have reactions in the contract.
   */
  private async loadReactionRows(
    db: Database | Transaction,
    rows: readonly MessageRow[],
  ): Promise<Map<string, ReactionRow[]>> {
    const result = new Map<string, ReactionRow[]>();
    const candidates = rows.filter(
      (row) => row.kind === 'user' && row.deletedAt === null,
    );
    if (candidates.length === 0) return result;
    const reactionRows = await db
      .select({
        messageId: messageReactions.messageId,
        userId: messageReactions.userId,
        emoji: messageReactions.emoji,
      })
      .from(messageReactions)
      .where(
        inArray(messageReactions.messageId, [
          ...new Set(candidates.map((row) => row.id)),
        ]),
      )
      .orderBy(asc(messageReactions.createdAt), asc(messageReactions.userId));
    for (const row of reactionRows) {
      const list = result.get(row.messageId) ?? [];
      list.push(row);
      result.set(row.messageId, list);
    }
    return result;
  }

  /**
   * Live quotes of a page of messages, keyed by quoted target id: one batched
   * query to `messages` for the whole page in the caller's snapshot (KAN-168).
   * A soft-deleted target stays in the map as a tombstone (`text: ''`, non-null
   * `deletedAt`); an edited target carries its current text. Rows without
   * `replyToMessageId` are skipped without a query. A physical delete clears
   * `replyToMessageId` through the FK, so a missing target is simply absent.
   */
  private async loadReplyTargets(
    db: Database | Transaction,
    conversationId: string,
    rows: readonly MessageRow[],
  ): Promise<Map<string, ReplyTo>> {
    const result = new Map<string, ReplyTo>();
    const targetIds = [
      ...new Set(
        rows
          .map((row) => row.replyToMessageId)
          .filter((id): id is string => id !== null),
      ),
    ];
    if (targetIds.length === 0) return result;
    const targets = await db
      .select({
        id: messages.id,
        userId: messages.userId,
        kind: messages.kind,
        text: messages.text,
        deletedAt: messages.deletedAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          inArray(messages.id, targetIds),
          inArray(messages.kind, ['user', 'integration']),
        ),
      );
    for (const target of targets) {
      if (target.kind !== 'user' && target.kind !== 'integration') continue;
      result.set(target.id, toReplyTo({ ...target, kind: target.kind }));
    }
    return result;
  }

  private async withThreadSummary(
    db: Database | Transaction,
    row: MessageRow,
    viewerId: string,
    mentions?: MessageMention[],
  ): Promise<Message> {
    const mentionsByMessage =
      mentions === undefined
        ? undefined
        : new Map<string, MessageMention[]>([[row.id, mentions]]);
    const { messages } = await this.withMessageDetails(
      db,
      row.conversationId,
      [row],
      viewerId,
      mentionsByMessage,
    );
    return messages[0] ?? toMessage(row, EMPTY_THREAD_SUMMARY, mentions ?? []);
  }

  /**
   * Adds the thread summary (KAN-123, KAN-140), mentions (KAN-154),
   * reactions (KAN-151) and live quotes (KAN-168) to messages: batched
   * queries for the whole page, in the caller's snapshot. A reply has the
   * empty summary; a system root cannot have replies.
   */
  private async withThreadSummaries(
    db: Database | Transaction,
    conversationId: string,
    rows: MessageRow[],
    viewerId: string,
    providedMentions?: Map<string, MessageMention[]>,
  ): Promise<Message[]> {
    const { messages } = await this.withMessageDetails(
      db,
      conversationId,
      rows,
      viewerId,
      providedMentions,
    );
    return messages;
  }

  private async withMessageDetails(
    db: Database | Transaction,
    conversationId: string,
    rows: MessageRow[],
    viewerId: string,
    providedMentions?: Map<string, MessageMention[]>,
  ): Promise<{ messages: Message[] }> {
    const mentions = providedMentions ?? (await this.loadMentions(db, rows));
    const reactionRowsByMessage = await this.loadReactionRows(db, rows);
    const reactionsOf = (row: MessageRow): MessageReaction[] =>
      row.kind === 'user' && row.deletedAt === null
        ? toReactions(reactionRowsByMessage.get(row.id) ?? [])
        : [];
    const replyTargets = await this.loadReplyTargets(db, conversationId, rows);
    const replyToOf = (row: MessageRow): ReplyTo | null =>
      row.replyToMessageId === null
        ? null
        : (replyTargets.get(row.replyToMessageId) ?? null);
    const rootIds = [
      ...new Set(rows.filter(isThreadRootMessage).map((row) => row.id)),
    ];
    if (rootIds.length === 0) {
      return {
        messages: rows.map((row) =>
          toMessage(
            row,
            EMPTY_THREAD_SUMMARY,
            mentions.get(row.id) ?? [],
            reactionsOf(row),
            undefined,
            replyToOf(row),
          ),
        ),
      };
    }

    const threadStates = await this.loadThreadStatesForViewer(
      db,
      conversationId,
      viewerId,
      rootIds,
    );
    const threadStateOf = (row: MessageRow) =>
      isThreadRootMessage(row) ? threadStates.get(row.id) : undefined;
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

    return {
      messages: rows.map((row) =>
        isThreadRootMessage(row)
          ? toMessage(
              row,
              summaries.get(row.id) ?? EMPTY_THREAD_SUMMARY,
              mentions.get(row.id) ?? [],
              reactionsOf(row),
              threadStateOf(row),
              replyToOf(row),
            )
          : toMessage(
              row,
              EMPTY_THREAD_SUMMARY,
              mentions.get(row.id) ?? [],
              reactionsOf(row),
              undefined,
              replyToOf(row),
            ),
      ),
    };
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

function messageNotReactable() {
  return new ConflictException('Message cannot have reactions', {
    errorCode: 'message_not_reactable',
  });
}

/**
 * Locks the conversation row for a pin or unpin and checks access again
 * after the lock is held (KAN-152, ADR-0020). The locking statement keeps its
 * READ COMMITTED snapshot while it waits: membership can be revoked and
 * another participant can pin a message in the meantime, and the waiting
 * request must neither mutate a pin created after it was checked nor act on
 * stale access. A fresh statement after the lock sees the committed changes.
 */
async function lockedConversationForPin(
  tx: Transaction,
  userId: string,
  conversationId: string,
) {
  const locked = await findAccessibleConversation(tx, userId, conversationId, {
    lock: true,
  });
  if (!locked) throw conversationNotFound();
  const current = await findAccessibleConversation(tx, userId, conversationId);
  if (!current) throw conversationNotFound();
  return current;
}

function pinsNotSupported() {
  return new ConflictException(
    'Pinned messages are not supported in self chats',
    {
      errorCode: 'pins_not_supported',
    },
  );
}

function messageNotPinnable() {
  return new ConflictException('Message cannot be pinned', {
    errorCode: 'message_not_pinnable',
  });
}

function messagePinLimit() {
  return new ConflictException('Conversation has too many pinned messages', {
    errorCode: 'message_pin_limit',
  });
}

function isPinnableMessage(row: MessageRow): boolean {
  return (
    (row.kind === 'user' || row.kind === 'integration') &&
    row.deletedAt === null
  );
}

/**
 * Groups reaction rows by emoji in palette order. Rows arrive ordered by
 * `created_at`, then `user_id` (see `loadReactionRows`), so each `userIds`
 * list has a stable order independent of the viewer (KAN-170).
 */
function toReactions(rows: readonly ReactionRow[]): MessageReaction[] {
  const byEmoji = new Map<MessageReactionEmoji, string[]>();
  for (const row of rows) {
    const users = byEmoji.get(row.emoji) ?? [];
    users.push(row.userId);
    byEmoji.set(row.emoji, users);
  }
  const reactions: MessageReaction[] = [];
  for (const emoji of MESSAGE_REACTION_EMOJIS) {
    const userIds = byEmoji.get(emoji);
    if (userIds !== undefined) reactions.push({ emoji, userIds });
  }
  return reactions;
}

function invalidMentionsError() {
  const body: ValidationErrorResponse = {
    statusCode: 400,
    message: 'Validation failed',
    error: 'Bad Request',
    errorCode: 'validation_failed',
    errors: [
      {
        path: 'text',
        code: 'custom',
        message: 'Mentioned users must be participants of this conversation',
      },
    ],
  };
  return new BadRequestException(body);
}

function toMentionList(mentions: readonly ResolvedMention[]): MessageMention[] {
  return mentions.map(({ id, name }) => ({ userId: id, name }));
}

/**
 * Ids from `names`, ordered by mention tokens in `text`, then any stored ids
 * missing from the text (stale rows) sorted for stable diagnostics.
 */
function orderedMentionIds(
  text: string,
  names: ReadonlyMap<string, string>,
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const id of extractMentionUserIds(text)) {
    if (names.has(id) && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  for (const id of [...names.keys()].sort()) {
    if (!seen.has(id)) ordered.push(id);
  }
  return ordered;
}

// The database gives a Date; the contract has an ISO string. The two source
// columns become one nullable `savedFrom` object (never leak the raw columns).
// `summary` is computed for roots by withThreadSummaries(); replies and system
// messages keep the empty summary.
function isThreadRootMessage(row: {
  kind: MessageKind;
  parentId: string | null;
}): boolean {
  return (
    (row.kind === 'user' || row.kind === 'integration') && row.parentId === null
  );
}

/**
 * A quoted message as the client sees it (KAN-168, ADR-0035): the current
 * text, or a tombstone with empty text and `deletedAt` set when the target is
 * soft-deleted.
 */
function toReplyTo(row: ReplyTargetRow): ReplyTo {
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    text: row.deletedAt === null ? row.text : '',
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function toMessage(
  row: MessageRow,
  summary: ThreadSummary = EMPTY_THREAD_SUMMARY,
  mentions: MessageMention[] = [],
  reactions: MessageReaction[] = [],
  threadState?: ThreadState,
  replyTo: ReplyTo | null = null,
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
    mentions: row.kind === 'user' && row.deletedAt === null ? mentions : [],
    reactions: row.kind === 'user' && row.deletedAt === null ? reactions : [],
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
    replyToMessageId: row.replyToMessageId,
    replyTo,
    replyCount: summary.replyCount,
    lastReplyAt: summary.lastReplyAt?.toISOString() ?? null,
    replyParticipantIds: summary.replyParticipantIds,
    threadSubscribed: threadState?.subscribed ?? false,
    threadUnreadCount: threadState?.unreadCount ?? 0,
    createdAt: row.createdAt.toISOString(),
  };
}
