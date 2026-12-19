import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { ValidationErrorResponse } from '../common/error.schema.js';
import { isForeignKeyViolation } from '../database/constraint-violation.js';
import { describeDatabaseError } from '../database/database-error.js';
import type { Database, Transaction } from '../database/database.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { chatRoom } from '../realtime/rooms.js';
import { users } from '../users/users.table.js';
import { workspaceNotFound } from '../workspaces/workspace-locks.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import { findAccessibleConversationIds } from './conversation-access.js';
import type { DirectMessage, SelfChat } from './conversations.schema.js';
import { conversationMembers, conversations } from './conversations.table.js';

/** Immediate membership re-checks while moving rooms before a retry is queued. */
export const ROOM_RECONCILE_ATTEMPTS = 3;
/** Pause before retrying a room reconciliation that hit a race or a failure. */
export const ROOM_RECONCILE_RETRY_MS = 5_000;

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
export class ConversationsService implements OnModuleDestroy {
  private readonly logger = new Logger(ConversationsService.name);
  private roomReconcileTimer?: NodeJS.Timeout;
  private readonly pendingRoomReconciles = new Map<
    string,
    { userId: string; workspaceId: string }
  >();
  private destroyed = false;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly rooms: RealtimeRooms,
  ) {}

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.roomReconcileTimer) clearTimeout(this.roomReconcileTimer);
    this.roomReconcileTimer = undefined;
    this.pendingRoomReconciles.clear();
  }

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
    return {
      id: conversation.id,
      workspaceId: conversation.workspaceId,
      otherUser: { id: other.id, name: other.name, isMember: true },
      lastChangeSeq: conversation.lastSeq,
      lastMessageAt: conversation.lastMessageAt?.toISOString() ?? null,
      createdAt: conversation.createdAt.toISOString(),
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
    return {
      id: conversation.id,
      workspaceId: conversation.workspaceId,
      lastChangeSeq: conversation.lastSeq,
      lastMessageAt: conversation.lastMessageAt?.toISOString() ?? null,
      createdAt: conversation.createdAt.toISOString(),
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

    const rows = await this.db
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
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspaceId,
      otherUser: {
        id: row.otherId,
        name: row.otherName,
        isMember: row.otherMembership !== null,
      },
      lastChangeSeq: row.lastSeq,
      lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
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
   * Whether the conversation is a personal self chat (KAN-108). The gateway
   * uses it to add the sender's `user:<id>` room to `message:new` only for
   * "Избранное"; other conversation kinds keep the room-only broadcast.
   */
  async isSelfChat(conversationId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.kind, 'self'),
        ),
      );
    return row !== undefined;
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
   * must not leave a removed user in the room. When the membership keeps
   * changing or a read fails, the reconciliation is retried in the
   * background, so a race cannot leave a wrong room forever.
   *
   * A successful pass schedules nothing more. A `socketsLeave` published by
   * another instance through Redis without confirmation can still arrive
   * after this instance’s join and take a socket out of `chat:<id>`: in a DM
   * that can miss incoming `message:new` until the socket reconnects or the
   * chat is opened again (`message:sync` catches up the changes); in a self
   * chat the sender’s `user:<id>` broadcast delivers `message:new` meanwhile
   * (KAN-108). A failed re-check after joining fails closed: the rooms joined
   * in this pass are left at once instead of relying on the in-memory retry
   * queue, which a stopped process would lose. With `leaveFirst` the sockets
   * are taken out before the first membership read, so a failed read cannot
   * delay a removal; the read then only decides whether to join them back.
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
    // check fails, take them out immediately: the retry queue lives only in
    // this process.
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
    // now rather than leave a possibly stale join to the background retry.
    leaveJoined();
    for (const userId of userIds) {
      this.queueRoomReconciliation(userId, workspaceId);
    }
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
      this.queueRoomReconciliation(userId, workspaceId);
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
      for (const userId of userIds) {
        this.queueRoomReconciliation(userId, workspaceId);
      }
    }
  }

  private async presenceOf(
    userIds: string[],
    workspaceId: string,
  ): Promise<Set<string>> {
    const members = await this.membersOf(userIds, workspaceId);
    return new Set(members.map((member) => member.userId));
  }

  private queueRoomReconciliation(userId: string, workspaceId: string): void {
    if (this.destroyed) return;
    const key = `${workspaceId}:${userId}`;
    this.pendingRoomReconciles.set(key, { userId, workspaceId });
    if (this.roomReconcileTimer) return;
    this.roomReconcileTimer = setTimeout(() => {
      this.roomReconcileTimer = undefined;
      void this.reconcilePendingRooms();
    }, ROOM_RECONCILE_RETRY_MS);
    this.roomReconcileTimer.unref();
  }

  private async reconcilePendingRooms(): Promise<void> {
    const pending = [...this.pendingRoomReconciles.values()];
    this.pendingRoomReconciles.clear();
    for (const { userId, workspaceId } of pending) {
      await this.reconcilePersonalRooms(
        userId,
        workspaceId,
        'Could not reconcile the conversation rooms of a member',
      );
    }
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
