import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { ValidationErrorResponse } from '../common/error.schema.js';
import { isForeignKeyViolation } from '../database/constraint-violation.js';
import { describeDatabaseError } from '../database/database-error.js';
import type { Database, Transaction } from '../database/database.js';
import { projectMembers } from '../projects/projects.table.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { chatRoom } from '../realtime/rooms.js';
import { users } from '../users/users.table.js';
import { workspaceNotFound } from '../workspaces/workspace-locks.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import {
  conversationNotFound,
  findAccessibleConversation,
  findAccessibleConversationIds,
} from './conversation-access.js';
import {
  conversationLastReadSeqSubquery,
  emptyReadState,
  loadConversationReadStates,
} from './conversation-read.js';
import type {
  ConversationReadState,
  DirectMessage,
  SelfChat,
} from './conversations.schema.js';
import { conversationMembers, conversations } from './conversations.table.js';

/** Immediate membership re-checks while moving rooms before failing closed. */
export const ROOM_RECONCILE_ATTEMPTS = 3;

// A read only snapshot: a list's rows (lastChangeSeq, lastMessageAt) and its
// read states are read as of one moment, so lastReadSeq cannot exceed the
// returned lastChangeSeq and counters match the rows (KAN-150).
const SNAPSHOT = {
  isolationLevel: 'repeatable read',
  accessMode: 'read only',
} as const;

const selfChatColumns = {
  id: conversations.id,
  workspaceId: conversations.workspaceId,
  lastSeq: conversations.lastSeq,
  lastMessageAt: conversations.lastMessageAt,
  createdAt: conversations.createdAt,
};

/**
 * Direct conversations (KAN-96, ADR-0019), personal self chats (KAN-108,
 * "Избранное") and the rooms of their sockets. Messages are in
 * MessagesService.
 *
 * Who may see a conversation: its members who are still members of its
 * workspace. Leaving the workspace keeps the conversation_members row, so the
 * conversation comes back if they are invited again (for a self chat the row
 * stays as well; only its owner can see it).
 */
@Injectable()
export class ConversationsService {
  private readonly logger = new Logger(ConversationsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly rooms: RealtimeRooms,
  ) {}

  /**
   * The direct conversation of the current user with `otherId` in the
   * workspace, created on the first call. 400 when `otherId` is the caller,
   * 404 when the caller is not a member of the workspace, or `otherId` is not.
   */
  async openDirectMessage(
    userId: string,
    workspaceId: string,
    otherId: string,
  ): Promise<DirectMessage> {
    // `===` is safe: idSchema lower-cases the id from the body, as PostgreSQL
    // returns `user.id` (src/common/id.schema.ts).
    if (otherId === userId) throw directMessageToSelf();
    // No locks: if one of them leaves the workspace at the same moment, the
    // conversation is simply read-only from the start, as after a later
    // removal.
    const people = await this.db
      .select({ id: users.id, name: users.name })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          inArray(workspaceMembers.userId, [userId, otherId]),
        ),
      );
    if (!people.some((person) => person.id === userId)) {
      throw workspaceNotFound();
    }
    const other = people.find((person) => person.id === otherId);
    if (!other) throw new NotFoundException('Member not found');

    // The pair in the order of the CHECK and the unique index. `<` of two
    // lower-case UUID strings is the order PostgreSQL gives `uuid` values.
    const [dmUserA, dmUserB] =
      userId < otherId ? [userId, otherId] : [otherId, userId];
    const conversation = await this.db.transaction(async (tx) => {
      // Two people opening it at once: the second INSERT waits for the
      // first one's commit and does nothing, then the SELECT finds the row.
      const [created] = await tx
        .insert(conversations)
        .values({ workspaceId, kind: 'dm', dmUserA, dmUserB })
        .onConflictDoNothing({
          target: [
            conversations.workspaceId,
            conversations.dmUserA,
            conversations.dmUserB,
          ],
        })
        .returning();
      if (created) {
        await tx.insert(conversationMembers).values([
          { conversationId: created.id, userId: dmUserA },
          { conversationId: created.id, userId: dmUserB },
        ]);
        return created;
      }
      const [found] = await tx
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.workspaceId, workspaceId),
            eq(conversations.dmUserA, dmUserA),
            eq(conversations.dmUserB, dmUserB),
          ),
        );
      // The row the INSERT stumbled on was deleted before this SELECT: its
      // workspace or one of the two users was deleted (FK cascade).
      if (!found) throw workspaceNotFound();
      return found;
    });

    // After the commit, so a socket that joins can already read it. Also for
    // a conversation that existed: joining twice does nothing.
    await this.reconcileOpenedRoom([userId, otherId], workspaceId, [
      chatRoom(conversation.id),
    ]);
    // Re-read the row and the read state in one snapshot after the room
    // work: lastChangeSeq and lastReadSeq come from the same moment, and a
    // user removed meanwhile gets 404 instead of stale conversation data.
    const { current, readState } = await this.db.transaction(async (tx) => {
      const current = await findAccessibleConversation(
        tx,
        userId,
        conversation.id,
      );
      if (!current) throw workspaceNotFound();
      const readState =
        (await loadConversationReadStates(tx, userId, [current.id])).get(
          current.id,
        ) ?? emptyReadState();
      return { current, readState };
    }, SNAPSHOT);
    return {
      id: current.id,
      workspaceId: current.workspaceId,
      otherUser: { id: other.id, name: other.name, isMember: true },
      lastChangeSeq: current.lastSeq,
      ...readState,
      lastMessageAt: current.lastMessageAt?.toISOString() ?? null,
      createdAt: current.createdAt.toISOString(),
    };
  }

  /**
   * The current user's self chat ("Избранное") in the workspace: the existing
   * one, or a new one without messages (KAN-108). Calling again returns the
   * same conversation. 404 for a non-member.
   */
  async openSelfChat(userId: string, workspaceId: string): Promise<SelfChat> {
    const [membership] = await this.db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );
    if (!membership) throw workspaceNotFound();

    const conversation = await this.db
      .transaction(async (tx) => {
        // Two requests at once: the partial unique index lets one INSERT through,
        // the second waits for its commit, does nothing, and the SELECT finds
        // the row.
        const [created] = await tx
          .insert(conversations)
          .values({ workspaceId, kind: 'self', ownerId: userId })
          .onConflictDoNothing({
            target: [conversations.workspaceId, conversations.ownerId],
            where: sql`${conversations.kind} = 'self'`,
          })
          .returning(selfChatColumns);
        if (created) {
          await tx.insert(conversationMembers).values({
            conversationId: created.id,
            userId,
          });
          return created;
        }
        const [found] = await tx
          .select(selfChatColumns)
          .from(conversations)
          .where(
            and(
              eq(conversations.workspaceId, workspaceId),
              eq(conversations.ownerId, userId),
              eq(conversations.kind, 'self'),
            ),
          );
        // The row the INSERT stumbled on was deleted before this SELECT: its
        // workspace or owner was deleted (FK cascade).
        if (!found) throw workspaceNotFound();
        return found;
      })
      .catch((err: unknown) => {
        // The workspace or the user was deleted between the membership read
        // and the INSERT.
        if (
          isForeignKeyViolation(err, 'conversations_workspace_id_fk') ||
          isForeignKeyViolation(err, 'conversations_owner_id_fk')
        ) {
          throw workspaceNotFound();
        }
        throw err;
      });

    // After the commit, so a socket that joins can already read it. Only the
    // owner's sockets join the room.
    await this.reconcileOpenedRoom([userId], workspaceId, [
      chatRoom(conversation.id),
    ]);
    // Re-read the row and the read state in one snapshot after the room
    // work: lastChangeSeq and lastReadSeq come from the same moment, and an
    // owner removed meanwhile gets 404 instead of stale conversation data.
    const { current, readState } = await this.db.transaction(async (tx) => {
      const current = await findAccessibleConversation(
        tx,
        userId,
        conversation.id,
      );
      if (!current) throw workspaceNotFound();
      const readState =
        (await loadConversationReadStates(tx, userId, [current.id])).get(
          current.id,
        ) ?? emptyReadState();
      return { current, readState };
    }, SNAPSHOT);
    return {
      id: current.id,
      workspaceId: current.workspaceId,
      lastChangeSeq: current.lastSeq,
      ...readState,
      lastMessageAt: current.lastMessageAt?.toISOString() ?? null,
      createdAt: current.createdAt.toISOString(),
    };
  }

  /**
   * The current user's direct conversations in the workspace, the latest
   * message first (a conversation without messages by when it was opened).
   * 404 for a non-member.
   */
  async findDirectMessages(
    userId: string,
    workspaceId: string,
  ): Promise<DirectMessage[]> {
    return this.db.transaction(async (tx) => {
      const [membership] = await tx
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, userId),
          ),
        );
      if (!membership) throw workspaceNotFound();

      const rows = await tx
        .select({
          id: conversations.id,
          workspaceId: conversations.workspaceId,
          lastSeq: conversations.lastSeq,
          lastMessageAt: conversations.lastMessageAt,
          createdAt: conversations.createdAt,
          otherId: users.id,
          otherName: users.name,
          // Set when the other person is still a member of the workspace.
          otherMembership: workspaceMembers.userId,
        })
        .from(conversationMembers)
        .innerJoin(
          conversations,
          eq(conversations.id, conversationMembers.conversationId),
        )
        // The other one of the pair.
        .innerJoin(
          users,
          or(
            and(
              eq(conversations.dmUserA, userId),
              eq(users.id, conversations.dmUserB),
            ),
            and(
              eq(conversations.dmUserB, userId),
              eq(users.id, conversations.dmUserA),
            ),
          ),
        )
        .leftJoin(
          workspaceMembers,
          and(
            eq(workspaceMembers.workspaceId, conversations.workspaceId),
            eq(workspaceMembers.userId, users.id),
          ),
        )
        .where(
          and(
            eq(conversationMembers.userId, userId),
            eq(conversations.workspaceId, workspaceId),
            eq(conversations.kind, 'dm'),
          ),
        )
        .orderBy(
          desc(
            sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`,
          ),
          asc(conversations.id),
        );
      const readStates = await loadConversationReadStates(
        tx,
        userId,
        rows.map((row) => row.id),
      );
      return rows.map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        otherUser: {
          id: row.otherId,
          name: row.otherName,
          isMember: row.otherMembership !== null,
        },
        lastChangeSeq: row.lastSeq,
        ...(readStates.get(row.id) ?? emptyReadState()),
        lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      }));
    }, SNAPSHOT);
  }

  /**
   * Marks a conversation read up to `lastReadSeq` (KAN-150). Access is
   * checked like reading the conversation (404 otherwise); the value is
   * clamped to the conversation's current `lastSeq` and never decreases the
   * current mark, so repeating the same or a smaller value is idempotent.
   * Returns the resulting read state; after commit, when the mark actually
   * grew, all the user's connections get `conversation:read_updated` in
   * their `user:<userId>` room.
   */
  async markRead(
    userId: string,
    conversationId: string,
    lastReadSeq: string,
  ): Promise<ConversationReadState> {
    const { updatedSeq, changed, fallback } = await this.db.transaction(
      async (tx) => {
        const conversation = await findAccessibleConversation(
          tx,
          userId,
          conversationId,
        );
        if (!conversation) throw conversationNotFound();
        const requested = BigInt(lastReadSeq);
        const cappedSeq =
          requested > BigInt(conversation.lastSeq)
            ? conversation.lastSeq
            : requested.toString();
        // Lock the workspace membership shared, so removing the user from the
        // workspace waits for this transaction; if the removal committed
        // first, the mark is not written and the request answers 404 instead
        // of saving a mark the user can no longer use (KAN-150).
        const [workspaceMember] = await tx
          .select({ userId: workspaceMembers.userId })
          .from(workspaceMembers)
          .where(
            and(
              eq(workspaceMembers.workspaceId, conversation.workspaceId),
              eq(workspaceMembers.userId, userId),
            ),
          )
          .for('share');
        if (!workspaceMember) throw conversationNotFound();
        const membership = and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        );
        // Lock the membership row so concurrent markRead() calls of the same
        // user are serialized and only the call that really moves the mark
        // sends conversation:read_updated (KAN-150).
        const [locked] = await tx
          .select({ lastReadSeq: conversationMembers.lastReadSeq })
          .from(conversationMembers)
          .where(membership)
          .for('update');
        let previous: string | undefined;
        let insertedSeq: string | undefined;
        if (locked) {
          previous = locked.lastReadSeq;
        } else {
          // Open channels and task discussions follow project membership, not
          // conversation_members: a legacy member may not have a row yet (the
          // startup backfill adds channel rows). Only such a member may get a
          // new row here; for every other kind the missing row means access
          // was lost. Its implicit read state is everything up to the current
          // lastSeq, so persisting that mark does not make old history unread
          // and is not a mark growth.
          const followsProject =
            conversation.kind === 'task' ||
            (conversation.kind === 'channel' &&
              conversation.isPrivate === false);
          if (!followsProject || conversation.projectId === null) {
            throw conversationNotFound();
          }
          // Lock the project membership row shared, so a concurrent removal
          // from the project waits until this transaction commits and then
          // removes the new row; if the removal committed first, the lock
          // finds no row and the request answers 404 instead of restoring a
          // stale membership (KAN-150).
          const [projectMember] = await tx
            .select({ userId: projectMembers.userId })
            .from(projectMembers)
            .where(
              and(
                eq(projectMembers.projectId, conversation.projectId),
                eq(projectMembers.userId, userId),
              ),
            )
            .for('share');
          if (!projectMember) throw conversationNotFound();
          const [inserted] = await tx
            .insert(conversationMembers)
            .values({
              conversationId,
              userId,
              lastReadSeq: conversationLastReadSeqSubquery(conversationId),
            })
            .onConflictDoNothing({
              target: [
                conversationMembers.conversationId,
                conversationMembers.userId,
              ],
            })
            .returning({ lastReadSeq: conversationMembers.lastReadSeq });
          if (inserted) {
            insertedSeq = inserted.lastReadSeq;
          } else {
            // The startup backfill or another markRead() inserted the row
            // between the lock and the insert: lock that row and apply the
            // mark to it.
            const [raced] = await tx
              .select({ lastReadSeq: conversationMembers.lastReadSeq })
              .from(conversationMembers)
              .where(membership)
              .for('update');
            if (!raced) throw conversationNotFound();
            previous = raced.lastReadSeq;
          }
        }
        let updatedSeq: string;
        let changed = false;
        if (insertedSeq !== undefined) {
          updatedSeq = insertedSeq;
        } else {
          if (previous === undefined) throw conversationNotFound();
          const [updated] = await tx
            .update(conversationMembers)
            .set({
              lastReadSeq: sql`GREATEST(${conversationMembers.lastReadSeq}, ${cappedSeq}::bigint)`,
            })
            .where(membership)
            .returning({ lastReadSeq: conversationMembers.lastReadSeq });
          if (!updated) throw conversationNotFound();
          updatedSeq = updated.lastReadSeq;
          changed = BigInt(updatedSeq) > BigInt(previous);
        }
        // The state inside the transaction is the fallback if the fresh read
        // after the commit fails: the mark is already persisted, so the event
        // must still be sent (KAN-150).
        const fallback = (
          await loadConversationReadStates(tx, userId, [conversationId])
        ).get(conversationId);
        return { updatedSeq, changed, fallback };
      },
    );
    // Read the state after the commit: a message that arrived while the mark
    // was being written is reflected in the answer and the event. The query
    // itself checks access in the same snapshot, so a user removed meanwhile
    // answers 404 instead of getting counters. If the fresh read fails, the
    // persisted mark is not lost: the state read inside the transaction is
    // used so the event is still delivered (KAN-150).
    let readState = fallback;
    let freshChecked = false;
    try {
      const fresh = await loadConversationReadStates(this.db, userId, [
        conversationId,
      ]);
      readState = fresh.get(conversationId);
      freshChecked = true;
    } catch (err) {
      this.logger.warn(
        `Could not refresh read state of conversation ${conversationId} after commit: ${describeDatabaseError(err)}; using the state saved with the mark`,
      );
    }
    if (freshChecked && readState === undefined) throw conversationNotFound();
    const state: ConversationReadState = {
      conversationId,
      ...(readState ?? { ...emptyReadState(), lastReadSeq: updatedSeq }),
    };
    if (changed && readState !== undefined) {
      this.rooms.emitConversationReadUpdated(userId, state);
    }
    return state;
  }

  /**
   * Ids of the conversations the user may see now, in every workspace: the
   * rooms a new socket joins.
   */
  async accessibleIds(userId: string): Promise<string[]> {
    return findAccessibleConversationIds(this.db, userId);
  }

  /**
   * Puts the user's sockets into the rooms of their direct conversations and
   * self chats in the workspace, on every instance. Call it after the commit
   * that made them a member again (an accepted invitation): the conversations
   * they had before a removal are open to them again (ADR-0019; a self chat
   * returns too, KAN-108). Project channels are restored by `ChannelsService`
   * when project or channel membership is added: a channel needs a project
   * membership too, which this check does not see (KAN-106). Never rejects,
   * like leaveWorkspaceRooms.
   */
  async joinWorkspaceRooms(userId: string, workspaceId: string): Promise<void> {
    await this.reconcilePersonalRooms(
      userId,
      workspaceId,
      'Could not put the sockets of a returning member into the conversation rooms',
    );
  }

  /**
   * Takes the user's sockets out of the rooms of their direct conversations
   * and self chats in the workspace, on every instance. Call it after the
   * commit that removed them from the workspace, so a socket connecting
   * meanwhile does not join them again (see RealtimeGateway). `knownRooms`,
   * read inside the removal transaction before the membership row was deleted,
   * are left at once: a failed read after the commit does not delay the first
   * removal (ADR-0020). `RealtimeRooms.leave()` removes local sockets
   * synchronously; other instances process the Redis `socketsLeave` without
   * confirmation and may still receive an in-flight `message:new` until they
   * handle it. After the immediate leave, the membership re-check restores
   * the rooms only if the user was invited back meanwhile. Channel rooms are
   * moved by `ChannelsService.leaveChannelRooms()`, which reconciles them with
   * the current access. Never rejects: the removal is already done, and the
   * rooms only decide where `message:new` goes; access to messages is checked
   * in the database anyway.
   */
  async leaveWorkspaceRooms(
    userId: string,
    workspaceId: string,
    knownRooms: readonly string[] = [],
  ): Promise<void> {
    if (knownRooms.length > 0) this.rooms.leave(userId, knownRooms);
    await this.reconcilePersonalRooms(
      userId,
      workspaceId,
      'Could not take the sockets of a removed member out of the conversation rooms',
      { leaveFirst: true },
    );
  }

  /**
   * Rooms of the user's direct conversations and self chats in the workspace,
   * read inside the caller's transaction before the membership row is deleted
   * (`MembersService`): the immediate leave then does not depend on a read
   * after the commit.
   */
  async workspaceRoomNames(
    tx: Transaction,
    workspaceId: string,
    userId: string,
  ): Promise<string[]> {
    return this.personalRoomsIn(tx, userId, workspaceId);
  }

  /**
   * Moves the sockets after an open or a workspace membership change to the
   * state the database holds now, and re-checks until the membership stops
   * changing between the read and the move (ADR-0020). Another hook may act
   * meanwhile: a late leave must not undo a new invitation, and a late join
   * must not leave a removed user in the room. A failed read or a membership
   * that keeps changing fails closed: the rooms joined in this pass are left
   * at once (or the sockets were already taken out by `leaveFirst`). Nothing
   * is retried in the background: a delayed task could read a membership
   * after a return and join after the next removal's leave, leaving an
   * excluded socket in the room if the process stops before its re-check
   * (ADR-0026). A member who is still in the workspace may miss events until
   * reconnecting or opening the chat (`message:sync` catches up).
   *
   * A `socketsLeave` published by another instance through Redis without
   * confirmation can still arrive after this instance’s join and take a
   * socket out of `chat:<id>`: in a DM that can miss incoming `message:new`
   * until the socket reconnects or the chat is opened again (`message:sync`
   * catches up the changes); in a self chat the sender’s `user:<id>`
   * broadcast delivers `message:new` meanwhile (KAN-108). A late remote
   * `socketsJoin` from this pass can arrive after a later removal’s
   * `socketsLeave` and re-subscribe the room until reconnect; a delayed
   * verification pass was rejected for the same reason as the background
   * retry. With `leaveFirst` the sockets are taken out before the first
   * membership read, so a failed read cannot delay a removal; the read then
   * only decides whether to join them back.
   */
  private async reconcileRooms(
    userIds: string[],
    workspaceId: string,
    rooms: string[],
    options: { leaveFirst?: boolean } = {},
  ): Promise<void> {
    const { leaveFirst = false } = options;
    if (leaveFirst) {
      for (const userId of userIds) {
        this.rooms.leave(userId, rooms);
      }
    }
    // Users this pass put into the rooms and has not taken out again. If a
    // check fails, take them out immediately without waiting for anything
    // else. This also undoes a join based on a stale first read that happened
    // after a removal's leave.
    const joined = new Set<string>();
    const leaveJoined = () => {
      for (const userId of joined) this.rooms.leave(userId, rooms);
      joined.clear();
    };
    try {
      let present = await this.presenceOf(userIds, workspaceId);
      for (let attempt = 0; attempt < ROOM_RECONCILE_ATTEMPTS; attempt += 1) {
        const inWorkspace = userIds.filter((userId) => present.has(userId));
        const absent = userIds.filter((userId) => !present.has(userId));
        if (inWorkspace.length > 0) {
          this.rooms.join(inWorkspace, rooms);
          for (const userId of inWorkspace) joined.add(userId);
        }
        for (const userId of absent) {
          // The first pass with `leaveFirst` already took the sockets out right
          // after the commit, before the membership read above; a later pass
          // repeats it to undo a stale join.
          if (!leaveFirst || attempt > 0) this.rooms.leave(userId, rooms);
          joined.delete(userId);
        }
        const after = await this.presenceOf(userIds, workspaceId);
        if (userIds.every((id) => present.has(id) === after.has(id))) {
          joined.clear();
          return;
        }
        present = after;
      }
    } catch (err) {
      leaveJoined();
      throw err;
    }
    // The membership kept changing between the reads: take the sockets out
    // now rather than leave a possibly stale join behind.
    leaveJoined();
  }

  private async reconcilePersonalRooms(
    userId: string,
    workspaceId: string,
    errorMessage: string,
    options: { leaveFirst?: boolean } = {},
  ): Promise<void> {
    try {
      const rooms = await this.personalWorkspaceRooms(userId, workspaceId);
      if (rooms.length > 0) {
        await this.reconcileRooms([userId], workspaceId, rooms, options);
      }
    } catch (err) {
      this.logger.error(`${errorMessage}: ${describeDatabaseError(err)}`);
    }
  }

  private async reconcileOpenedRoom(
    userIds: string[],
    workspaceId: string,
    rooms: string[],
  ): Promise<void> {
    try {
      await this.reconcileRooms(userIds, workspaceId, rooms);
    } catch (err) {
      this.logger.error(
        `Could not reconcile the conversation rooms after opening: ${describeDatabaseError(err)}`,
      );
    }
  }

  private async presenceOf(
    userIds: string[],
    workspaceId: string,
  ): Promise<Set<string>> {
    const members = await this.membersOf(userIds, workspaceId);
    return new Set(members.map((member) => member.userId));
  }

  /** The given users' rows in the workspace membership table. */
  private async membersOf(
    userIds: string[],
    workspaceId: string,
  ): Promise<{ userId: string }[]> {
    return this.db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          inArray(workspaceMembers.userId, userIds),
        ),
      );
  }

  /**
   * Rooms of every direct conversation and self chat row the user is in, in
   * the workspace.
   */
  private async personalWorkspaceRooms(
    userId: string,
    workspaceId: string,
  ): Promise<string[]> {
    return this.personalRoomsIn(this.db, userId, workspaceId);
  }

  private async personalRoomsIn(
    db: Database | Transaction,
    userId: string,
    workspaceId: string,
  ): Promise<string[]> {
    const rows = await db
      .select({ id: conversations.id })
      .from(conversationMembers)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationMembers.conversationId),
      )
      .where(
        and(
          eq(conversationMembers.userId, userId),
          eq(conversations.workspaceId, workspaceId),
          inArray(conversations.kind, ['dm', 'self']),
        ),
      );
    return rows.map((row) => chatRoom(row.id));
  }
}

// Same shape as a 400 of the validation pipe (src/common/validation.ts), so the
// client shows it like any other invalid value.
function directMessageToSelf() {
  const body: ValidationErrorResponse = {
    statusCode: 400,
    message: 'Validation failed',
    error: 'Bad Request',
    errorCode: 'validation_failed',
    errors: [
      {
        path: 'userId',
        code: 'custom',
        message: 'Must be another member, not the current user',
      },
    ],
  };
  return new BadRequestException(body);
}
