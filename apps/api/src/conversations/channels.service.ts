import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Message } from '@app/shared';
import { and, asc, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { describeDatabaseError } from '../database/database-error.js';
import type { Database, Transaction } from '../database/database.js';
import { isUniqueViolation } from '../database/unique-violation.js';
import { findProjectAccess } from '../projects/project-access.js';
import {
  canCreateChannel,
  canManageClosedChannel,
} from '../projects/project-permissions.js';
import { projectMembers } from '../projects/projects.table.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { chatRoom } from '../realtime/rooms.js';
import { users } from '../users/users.table.js';
import { lockMembership } from '../workspaces/workspace-locks.js';
import { findAccessibleConversationIds } from './conversation-access.js';
import type {
  Channel,
  ChannelMember,
  CreateChannelRequest,
} from './conversations.schema.js';
import { conversationMembers, conversations } from './conversations.table.js';
import { MessagesService } from './messages.service.js';

/** The public channel every project starts with (KAN-106). */
export const DEFAULT_CHANNEL_NAME = 'Обсуждения';

const channelColumns = {
  id: conversations.id,
  workspaceId: conversations.workspaceId,
  projectId: conversations.projectId,
  name: conversations.name,
  isPrivate: conversations.isPrivate,
  lastSeq: conversations.lastSeq,
  lastMessageAt: conversations.lastMessageAt,
  createdAt: conversations.createdAt,
};

interface ChannelRow {
  id: string;
  workspaceId: string;
  projectId: string | null;
  name: string | null;
  isPrivate: boolean | null;
  lastSeq: string;
  lastMessageAt: Date | null;
  createdAt: Date;
}

interface ChannelWithMemberRow extends ChannelRow {
  memberUserId: string | null;
}

/**
 * Project channels (KAN-106): open and closed channels of a project, their
 * members, and the project/workspace hooks that keep channel membership in
 * sync with project membership. Messages go through MessagesService.
 *
 * Who may do what — docs/permissions.md, "Каналы проекта: открытые и закрытые":
 * - a Project Admin creates channels and manages closed channels' members;
 * - every project member is in every open channel automatically;
 * - a closed channel is read only by its members; a Project Admin sees its
 *   card and may join it themselves, a Developer only by invitation.
 */
@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly messages: MessagesService,
    private readonly rooms: RealtimeRooms,
  ) {}

  // The project channels API.

  /**
   * Channels of the project the caller may see: a Project Admin sees all
   * channels (a closed one they have not joined with `isMember: false`), a
   * Developer sees open channels and the closed ones they are in. 403 for a
   * workspace Owner or Admin who has not joined the project.
   */
  async findAll(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<Channel[]> {
    const { projectRole } = await findProjectAccess(
      this.db,
      userId,
      workspaceId,
      projectId,
    );
    if (projectRole === null) {
      throw new ForbiddenException('Join the project to see its channels');
    }
    let rows = await this.selectChannels(userId, projectId, projectRole);
    // A project created by the previous API between the migration and the
    // switch to this one has no default channel (KAN-106). Create it
    // idempotently, so such a project still gets «Обсуждения». Checked by the
    // default channel itself, not by an empty list: a Developer may not see
    // closed channels, and a channel could have been created before a read.
    const hasDefault = rows.some(
      (row) => row.name === DEFAULT_CHANNEL_NAME && row.isPrivate === false,
    );
    if (!hasDefault) {
      await this.ensureDefaultChannel(userId, workspaceId, projectId);
      rows = await this.selectChannels(userId, projectId, projectRole);
    }
    return rows.map((row) =>
      toChannel(row, row.memberUserId !== null || row.isPrivate === false),
    );
  }

  /**
   * The channel card: a Project Admin sees every channel of the project; a
   * Developer sees open channels and closed ones they are in, the others are
   * 404 like a missing channel.
   */
  async findOne(
    userId: string,
    workspaceId: string,
    projectId: string,
    channelId: string,
  ): Promise<Channel> {
    const { projectRole } = await findProjectAccess(
      this.db,
      userId,
      workspaceId,
      projectId,
    );
    if (projectRole === null) {
      throw new ForbiddenException('Join the project to see its channels');
    }
    const row = await this.findChannelWithMembership(
      this.db,
      userId,
      workspaceId,
      projectId,
      channelId,
    );
    if (!row) throw channelNotFound();
    const isMember = row.memberUserId !== null || row.isPrivate === false;
    if (projectRole !== 'project_admin' && row.isPrivate && !isMember) {
      throw channelNotFound();
    }
    return toChannel(row, isMember);
  }

  /**
   * Creates a channel in the project. Only a Project Admin; a name repeated
   * in the project (any case, open or closed) is 409 `channel_name_taken`.
   * An open channel gets every project member at once; a closed one only its
   * creator. Everything is one transaction.
   */
  async create(
    userId: string,
    workspaceId: string,
    projectId: string,
    body: CreateChannelRequest,
  ): Promise<Channel> {
    let channelId = '';
    let memberIds: string[] = [];
    let created: Channel;
    try {
      created = await this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        const { projectRole } = await findProjectAccess(
          tx,
          userId,
          workspaceId,
          projectId,
        );
        if (!canCreateChannel(projectRole)) {
          throw new ForbiddenException(
            'Only a Project Admin may create channels',
          );
        }
        const [row] = await tx
          .insert(conversations)
          .values({
            workspaceId,
            kind: 'channel',
            projectId,
            name: body.name,
            isPrivate: body.isPrivate,
          })
          .returning(channelColumns);
        if (body.isPrivate) {
          memberIds = [userId];
        } else {
          const members = await tx
            .select({ userId: projectMembers.userId })
            .from(projectMembers)
            .where(eq(projectMembers.projectId, projectId));
          memberIds = members.map((member) => member.userId);
        }
        if (memberIds.length > 0) {
          await tx.insert(conversationMembers).values(
            memberIds.map((memberId) => ({
              conversationId: row.id,
              userId: memberId,
            })),
          );
        }
        channelId = row.id;
        return toChannel(row, true);
      });
    } catch (err) {
      if (isUniqueViolation(err, 'conversations_project_name_unique')) {
        throw new ConflictException(
          'A channel with this name is already in the project',
          { errorCode: 'channel_name_taken' },
        );
      }
      throw err;
    }
    if (body.isPrivate) {
      await this.joinChannelRooms(userId, [channelId]);
    } else {
      await this.joinProjectChannelRooms(projectId, channelId, memberIds);
    }
    return created;
  }

  /**
   * A Project Admin joins a closed channel themselves (409 when already in).
   * Adds the membership and a system message "X присоединился", then puts
   * their sockets into the channel room and broadcasts it.
   */
  async join(
    userId: string,
    workspaceId: string,
    projectId: string,
    channelId: string,
  ): Promise<Channel> {
    let channel: Channel;
    let message: Message;
    try {
      const result = await this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        const { projectRole } = await findProjectAccess(
          tx,
          userId,
          workspaceId,
          projectId,
        );
        if (projectRole === null) {
          throw new ForbiddenException('Join the project to join its channels');
        }
        const row = await this.findChannelWithMembership(
          tx,
          userId,
          workspaceId,
          projectId,
          channelId,
        );
        if (!row) throw channelNotFound();
        if (!row.isPrivate) {
          throw new BadRequestException('Only a closed channel may be joined');
        }
        if (!canManageClosedChannel(projectRole)) {
          // A Developer must not learn a closed channel exists from the
          // difference between 403 and 404 (docs/permissions.md).
          if (row.memberUserId === null) throw channelNotFound();
          throw new ForbiddenException(
            'Only a Project Admin may join a closed channel',
          );
        }
        const [existing] = await tx
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, channelId),
              eq(conversationMembers.userId, userId),
            ),
          );
        if (existing) {
          throw new ConflictException('You are in the channel already', {
            errorCode: 'already_channel_member',
          });
        }
        await tx
          .insert(conversationMembers)
          .values({ conversationId: channelId, userId });
        const [person] = await tx
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, userId));
        const systemMessage = await this.messages.addSystemMessage(
          tx,
          channelId,
          `${person.name} присоединился`,
        );
        return {
          channel: toChannel(
            {
              ...row,
              lastSeq: systemMessage.seq,
              lastMessageAt: new Date(systemMessage.createdAt),
            },
            true,
          ),
          message: systemMessage,
        };
      });
      channel = result.channel;
      message = result.message;
    } catch (err) {
      // Another request inserted the same member between the check and the
      // insert: the primary key catches it.
      if (isUniqueViolation(err, 'conversation_members_pk')) {
        throw new ConflictException('You are in the channel already', {
          errorCode: 'already_channel_member',
        });
      }
      throw err;
    }
    await this.joinChannelRooms(userId, [channelId]);
    this.rooms.emitNewMessage(channelId, message);
    return channel;
  }

  /**
   * A Project Admin invites a project member to a closed channel: 404 when the
   * user is not in the project, 409 `already_channel_member` when in the
   * channel already. Adds a system message "X присоединился".
   */
  async addMember(
    actorId: string,
    workspaceId: string,
    projectId: string,
    channelId: string,
    targetId: string,
  ): Promise<ChannelMember> {
    let member: ChannelMember;
    let message: Message;
    try {
      const result = await this.db.transaction(async (tx) => {
        await lockMembership(tx, actorId, workspaceId);
        const { projectRole } = await findProjectAccess(
          tx,
          actorId,
          workspaceId,
          projectId,
        );
        if (!canManageClosedChannel(projectRole)) {
          throw new ForbiddenException(
            'Only a Project Admin manages channel members',
          );
        }
        const channel = await this.findChannelInProject(
          tx,
          projectId,
          channelId,
        );
        if (!channel) throw channelNotFound();
        if (!channel.isPrivate) throw publicChannelMembersException();
        const [target] = await tx
          .select({ userId: projectMembers.userId, name: users.name })
          .from(projectMembers)
          .innerJoin(users, eq(users.id, projectMembers.userId))
          .where(
            and(
              eq(projectMembers.projectId, projectId),
              eq(projectMembers.userId, targetId),
            ),
          );
        if (!target) {
          throw new NotFoundException(
            'The user is not a member of the project',
          );
        }
        const [existing] = await tx
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, channelId),
              eq(conversationMembers.userId, targetId),
            ),
          );
        if (existing) {
          throw new ConflictException('The user is in the channel already', {
            errorCode: 'already_channel_member',
          });
        }
        const [inserted] = await tx
          .insert(conversationMembers)
          .values({ conversationId: channelId, userId: targetId })
          .returning({ createdAt: conversationMembers.createdAt });
        const systemMessage = await this.messages.addSystemMessage(
          tx,
          channelId,
          `${target.name} присоединился`,
        );
        return {
          member: {
            userId: target.userId,
            name: target.name,
            joinedAt: inserted.createdAt.toISOString(),
          },
          message: systemMessage,
        };
      });
      member = result.member;
      message = result.message;
    } catch (err) {
      // Another request inserted the same member between the check and the
      // insert: the primary key catches it.
      if (isUniqueViolation(err, 'conversation_members_pk')) {
        throw new ConflictException('The user is in the channel already', {
          errorCode: 'already_channel_member',
        });
      }
      throw err;
    }
    await this.joinChannelRooms(targetId, [channelId]);
    this.rooms.emitNewMessage(channelId, message);
    return member;
  }

  /**
   * A Project Admin removes a member from a closed channel, themselves
   * included: the channel stays even when empty. Adds a system message, takes
   * the removed user's sockets out of the room and broadcasts to the rest.
   */
  async removeMember(
    actorId: string,
    workspaceId: string,
    projectId: string,
    channelId: string,
    targetId: string,
  ): Promise<void> {
    const message = await this.db.transaction(async (tx) => {
      await lockMembership(tx, actorId, workspaceId);
      const { projectRole } = await findProjectAccess(
        tx,
        actorId,
        workspaceId,
        projectId,
      );
      if (!canManageClosedChannel(projectRole)) {
        throw new ForbiddenException(
          'Only a Project Admin manages channel members',
        );
      }
      const channel = await this.findChannelInProject(tx, projectId, channelId);
      if (!channel) throw channelNotFound();
      if (!channel.isPrivate) throw publicChannelMembersException();
      const [member] = await tx
        .select({
          userId: conversationMembers.userId,
          name: users.name,
        })
        .from(conversationMembers)
        .innerJoin(users, eq(users.id, conversationMembers.userId))
        .where(
          and(
            eq(conversationMembers.conversationId, channelId),
            eq(conversationMembers.userId, targetId),
          ),
        );
      if (!member) throw new NotFoundException('Channel member not found');
      await tx
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, channelId),
            eq(conversationMembers.userId, targetId),
          ),
        );
      const text =
        targetId === actorId
          ? `${member.name} покинул канал`
          : `${member.name} исключён из канала`;
      return this.messages.addSystemMessage(tx, channelId, text);
    });
    await this.leaveChannelRooms(targetId, [channelId]);
    this.rooms.emitNewMessage(channelId, message);
  }

  // Hooks for projects and workspace membership.

  /** Creates the default open channel with all the project's members in it. */
  async createDefaultChannel(
    tx: Transaction,
    projectId: string,
    workspaceId: string,
    userIds: readonly string[],
  ): Promise<string> {
    const [channel] = await tx
      .insert(conversations)
      .values({
        workspaceId,
        kind: 'channel',
        projectId,
        name: DEFAULT_CHANNEL_NAME,
        isPrivate: false,
      })
      .returning({ id: conversations.id });
    if (userIds.length > 0) {
      await tx.insert(conversationMembers).values(
        userIds.map((userId) => ({
          conversationId: channel.id,
          userId,
        })),
      );
    }
    return channel.id;
  }

  /**
   * Adds a new project member to every open channel of the project inside
   * the caller's transaction; returns those channel ids so their sockets can
   * join the rooms after the commit.
   */
  async addToPublicChannels(
    tx: Transaction,
    projectId: string,
    userId: string,
  ): Promise<string[]> {
    const channels = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.projectId, projectId),
          eq(conversations.kind, 'channel'),
          eq(conversations.isPrivate, false),
        ),
      );
    if (channels.length === 0) return [];
    await tx
      .insert(conversationMembers)
      .values(
        channels.map((channel) => ({
          conversationId: channel.id,
          userId,
        })),
      )
      .onConflictDoNothing();
    return channels.map((channel) => channel.id);
  }

  /**
   * Removes the user from every channel of the project inside the caller's
   * transaction; returns the channel ids they were in.
   */
  async removeFromProjectChannels(
    tx: Transaction,
    projectId: string,
    userId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationMembers.conversationId),
      )
      .where(
        and(
          eq(conversationMembers.userId, userId),
          eq(conversations.projectId, projectId),
          eq(conversations.kind, 'channel'),
        ),
      );
    const channelIds = rows.map((row) => row.conversationId);
    if (channelIds.length > 0) {
      await tx
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.userId, userId),
            inArray(conversationMembers.conversationId, channelIds),
          ),
        );
    }
    return channelIds;
  }

  /**
   * Removes the user from every channel of the workspace inside the caller's
   * transaction; returns the channel ids they were in.
   */
  async removeFromWorkspaceChannels(
    tx: Transaction,
    workspaceId: string,
    userId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationMembers.conversationId),
      )
      .where(
        and(
          eq(conversationMembers.userId, userId),
          eq(conversations.workspaceId, workspaceId),
          eq(conversations.kind, 'channel'),
        ),
      );
    const channelIds = rows.map((row) => row.conversationId);
    if (channelIds.length > 0) {
      await tx
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.userId, userId),
            inArray(conversationMembers.conversationId, channelIds),
          ),
        );
    }
    return channelIds;
  }

  /**
   * Puts the user's sockets into the rooms of these channels, then checks
   * access again and leaves the ones lost in the meantime (ADR-0020). Never
   * rejects: the membership change is already committed.
   */
  async joinChannelRooms(
    userId: string,
    channelIds: readonly string[],
  ): Promise<void> {
    if (channelIds.length === 0) return;
    const rooms = channelIds.map(chatRoom);
    this.rooms.join([userId], rooms);
    try {
      const accessible = new Set(
        await findAccessibleConversationIds(this.db, userId),
      );
      const lost = channelIds
        .filter((channelId) => !accessible.has(channelId))
        .map(chatRoom);
      if (lost.length > 0) this.rooms.leave(userId, lost);
    } catch (err) {
      // Fail closed: without a successful re-check we cannot tell whether
      // the user lost access in the meantime, so leave the rooms.
      this.rooms.leave(userId, rooms);
      this.logger.error(
        `Could not re-check the channel rooms of a member: ${describeDatabaseError(err)}`,
      );
    }
  }

  /**
   * Takes the user's sockets out of these channel rooms, then checks the
   * current access and restores the rooms of the channels the user has access
   * to again. A late leave after a removal must not cancel a new membership:
   * e.g. removal from the workspace, then a new invitation and a fresh join.
   * Restoration uses `joinChannelRooms()`, which also re-checks the access
   * after joining (ADR-0020). Never rejects: the membership change is already
   * committed.
   */
  async leaveChannelRooms(
    userId: string,
    channelIds: readonly string[],
  ): Promise<void> {
    if (channelIds.length === 0) return;
    this.rooms.leave(userId, channelIds.map(chatRoom));
    try {
      const accessible = new Set(
        await findAccessibleConversationIds(this.db, userId),
      );
      const restoredIds = channelIds.filter((id) => accessible.has(id));
      if (restoredIds.length > 0) {
        await this.joinChannelRooms(userId, restoredIds);
      }
    } catch (err) {
      // Fail closed: the sockets are out already; if access was restored
      // meanwhile, a new join will put them back.
      this.logger.error(
        `Could not re-check the channel rooms of a removed member: ${describeDatabaseError(err)}`,
      );
    }
  }

  // Internals.

  /**
   * Puts the sockets of all these users into a channel's room, then checks
   * again that they are still in the project and takes out the ones removed
   * in the meantime (ADR-0020). Used after creating an open channel and its
   * project's default channel. Never rejects: the commit has happened.
   */
  async joinProjectChannelRooms(
    projectId: string,
    channelId: string,
    userIds: readonly string[],
  ): Promise<void> {
    if (userIds.length === 0) return;
    const rooms = [chatRoom(channelId)];
    this.rooms.join([...userIds], rooms);
    try {
      const still = await this.db
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, projectId),
            inArray(projectMembers.userId, [...userIds]),
          ),
        );
      const stillSet = new Set(still.map((row) => row.userId));
      for (const userId of userIds) {
        if (!stillSet.has(userId)) this.rooms.leave(userId, rooms);
      }
    } catch (err) {
      // Fail closed: leave every user's sockets out of the new room when the
      // membership re-check failed.
      for (const userId of userIds) this.rooms.leave(userId, rooms);
      this.logger.error(
        `Could not re-check the channel rooms of project members: ${describeDatabaseError(err)}`,
      );
    }
  }

  private async selectChannels(
    userId: string,
    projectId: string,
    projectRole: 'project_admin' | 'developer',
  ): Promise<ChannelWithMemberRow[]> {
    return this.db
      .select({
        ...channelColumns,
        memberUserId: conversationMembers.userId,
      })
      .from(conversations)
      .leftJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, conversations.id),
          eq(conversationMembers.userId, userId),
        ),
      )
      .where(
        and(
          eq(conversations.projectId, projectId),
          eq(conversations.kind, 'channel'),
          projectRole === 'project_admin'
            ? undefined
            : or(
                eq(conversations.isPrivate, false),
                isNotNull(conversationMembers.userId),
              ),
        ),
      )
      .orderBy(asc(conversations.createdAt), asc(conversations.id));
  }

  /**
   * Creates the default public channel for a project that has none, e.g. one
   * the old API created after the KAN-106 migration ran but before the new API
   * replaced it. The unique index makes a racing second call harmless.
   */
  private async ensureDefaultChannel(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<void> {
    let created: { channelId: string; memberIds: string[] } | null;
    try {
      created = await this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        const { projectRole } = await findProjectAccess(
          tx,
          userId,
          workspaceId,
          projectId,
        );
        if (projectRole === null) {
          throw new ForbiddenException('Join the project to see its channels');
        }
        const members = await tx
          .select({ userId: projectMembers.userId })
          .from(projectMembers)
          .where(eq(projectMembers.projectId, projectId));
        const memberIds = members.map((member) => member.userId);
        const [channel] = await tx
          .insert(conversations)
          .values({
            workspaceId,
            kind: 'channel',
            projectId,
            name: DEFAULT_CHANNEL_NAME,
            isPrivate: false,
          })
          .returning({ id: conversations.id });
        if (memberIds.length > 0) {
          await tx.insert(conversationMembers).values(
            memberIds.map((memberId) => ({
              conversationId: channel.id,
              userId: memberId,
            })),
          );
        }
        return { channelId: channel.id, memberIds };
      });
    } catch (err) {
      // Another request created «Обсуждения» between the read and the insert:
      // the unique index names it; the caller's next read returns it.
      if (isUniqueViolation(err, 'conversations_project_name_unique')) {
        return;
      }
      throw err;
    }
    await this.joinProjectChannelRooms(
      projectId,
      created.channelId,
      created.memberIds,
    );
  }

  private async findChannelInProject(
    db: Database | Transaction,
    projectId: string,
    channelId: string,
  ): Promise<ChannelRow | undefined> {
    const [row] = await db
      .select(channelColumns)
      .from(conversations)
      .where(
        and(
          eq(conversations.id, channelId),
          eq(conversations.projectId, projectId),
          eq(conversations.kind, 'channel'),
        ),
      );
    return row;
  }

  private async findChannelWithMembership(
    db: Database | Transaction,
    userId: string,
    workspaceId: string,
    projectId: string,
    channelId: string,
  ): Promise<ChannelWithMemberRow | undefined> {
    const [row] = await db
      .select({
        ...channelColumns,
        memberUserId: conversationMembers.userId,
      })
      .from(conversations)
      .leftJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, conversations.id),
          eq(conversationMembers.userId, userId),
        ),
      )
      .where(
        and(
          eq(conversations.id, channelId),
          eq(conversations.projectId, projectId),
          eq(conversations.workspaceId, workspaceId),
          eq(conversations.kind, 'channel'),
        ),
      );
    return row;
  }
}

function toChannel(row: ChannelRow, isMember: boolean): Channel {
  if (row.projectId === null || row.name === null || row.isPrivate === null) {
    throw new Error('Channel row is missing channel fields');
  }
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    name: row.name,
    isPrivate: row.isPrivate,
    isMember,
    lastChangeSeq: row.lastSeq,
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function channelNotFound() {
  return new NotFoundException('Channel not found');
}

function publicChannelMembersException() {
  return new BadRequestException('Only a closed channel has managed members');
}
