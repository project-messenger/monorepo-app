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
import type { Database } from '../database/database.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { chatRoom } from '../realtime/rooms.js';
import { users } from '../users/users.table.js';
import { workspaceNotFound } from '../workspaces/workspace-locks.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import { findAccessibleConversationIds } from './conversation-access.js';
import type { DirectMessage, SelfChat } from './conversations.schema.js';
import { conversationMembers, conversations } from './conversations.table.js';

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
    const room = [chatRoom(conversation.id)];
    this.rooms.join([userId, otherId], room);
    // Removed between the first read and the join: the removal may have taken
    // the sockets out before they came in (ADR-0020).
    await this.leaveIfRemoved([userId, otherId], workspaceId, room);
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
    const room = [chatRoom(conversation.id)];
    this.rooms.join([userId], room);
    // Removed between the first read and the join: the removal may have taken
    // the sockets out before they came in (ADR-0020).
    await this.leaveIfRemoved([userId], workspaceId, room);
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
    try {
      const rooms = await this.personalWorkspaceRooms(userId, workspaceId);
      if (rooms.length === 0) return;
      this.rooms.join([userId], rooms);
      // Removed again between the commit and the join: the removal may have
      // taken the sockets out before they came in.
      await this.leaveIfRemoved([userId], workspaceId, rooms);
    } catch (err) {
      this.logger.error(
        `Could not put the sockets of a returning member into the conversation rooms: ${describeDatabaseError(err)}`,
      );
    }
  }

  /**
   * Takes the user's sockets out of the rooms of their direct conversations
   * and self chats in the workspace, on every instance. Call it after the
   * commit that removed them from the workspace, so a socket connecting
   * meanwhile does not join them again (see RealtimeGateway). Channel rooms
   * are moved by `ChannelsService.leaveChannelRooms()`, which reconciles them
   * with the current access. Never rejects: the removal is already done, and
   * the rooms only decide where `message:new` goes; access to messages is
   * checked in the database anyway.
   */
  async leaveWorkspaceRooms(
    userId: string,
    workspaceId: string,
  ): Promise<void> {
    try {
      const rooms = await this.personalWorkspaceRooms(userId, workspaceId);
      if (rooms.length === 0) return;
      this.rooms.leave(userId, rooms);
      // Invited back between the removal and the leave: the invitation hook
      // may have put the sockets into the rooms before they were taken out.
      await this.joinIfMember([userId], workspaceId, rooms);
    } catch (err) {
      this.logger.error(
        `Could not take the sockets of a removed member out of the conversation rooms: ${describeDatabaseError(err)}`,
      );
    }
  }

  /**
   * Reads the membership once more after a join and takes those no longer in
   * the workspace out of `rooms` again, as on connection (RealtimeGateway).
   * Otherwise a removal at that moment would leave their sockets in the
   * rooms until they reconnect (ADR-0020). Someone invited back after the
   * read is joined again (with its own re-check), so a late leave does not
   * cancel the new membership.
   */
  private async leaveIfRemoved(
    userIds: string[],
    workspaceId: string,
    rooms: string[],
  ): Promise<void> {
    const members = await this.membersOf(userIds, workspaceId);
    const removed = userIds.filter(
      (userId) => !members.some((member) => member.userId === userId),
    );
    for (const userId of removed) {
      this.rooms.leave(userId, rooms);
    }
    if (removed.length > 0) {
      await this.joinIfMember(removed, workspaceId, rooms);
    }
  }

  /**
   * Reads the membership and puts those in the workspace into `rooms`: a
   * removal and a new invitation can overlap, and a late leave must not undo
   * the returning member's rooms. After joining, reads the membership once
   * more and takes out those removed between the read and the join.
   */
  private async joinIfMember(
    userIds: string[],
    workspaceId: string,
    rooms: string[],
  ): Promise<void> {
    const members = await this.membersOf(userIds, workspaceId);
    const present = userIds.filter((userId) =>
      members.some((member) => member.userId === userId),
    );
    if (present.length === 0) return;
    for (const userId of present) {
      this.rooms.join([userId], rooms);
    }
    const still = await this.membersOf(present, workspaceId);
    for (const userId of present) {
      if (!still.some((member) => member.userId === userId)) {
        this.rooms.leave(userId, rooms);
      }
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
    const rows = await this.db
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
