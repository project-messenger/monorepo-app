import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Message } from '@app/shared';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { ValidationErrorResponse } from '../common/error.schema.js';
import type { Database, Transaction } from '../database/database.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import { isUniqueViolation } from '../database/constraint-violation.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { users } from '../users/users.table.js';
import {
  lockMembership,
  workspaceNotFound,
} from '../workspaces/workspace-locks.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import { ChannelsService } from './channels.service.js';
import {
  conversationLastReadSeqSubquery,
  emptyReadState,
  loadConversationReadStates,
  type ConversationReadStateFields,
} from './conversation-read.js';
import type {
  CreateGroupRequest,
  Group,
  GroupMember,
  UpdateGroupRequest,
} from './conversations.schema.js';
import { conversationMembers, conversations } from './conversations.table.js';
import { MessagesService } from './messages.service.js';

/** The largest number of participants in a group, the owner included (KAN-107). */
export const GROUP_MAX_MEMBERS = 100;

// A read only snapshot, as in MessagesService: the group row and its members
// are read as of one moment, so an owner leaving meanwhile cannot disappear
// from `members` while still being named in `ownerId` of the same answer.
const SNAPSHOT = {
  isolationLevel: 'repeatable read',
  accessMode: 'read only',
} as const;

const groupColumns = {
  id: conversations.id,
  workspaceId: conversations.workspaceId,
  ownerId: conversations.ownerId,
  name: conversations.name,
  lastSeq: conversations.lastSeq,
  lastMessageAt: conversations.lastMessageAt,
  createdAt: conversations.createdAt,
};

interface GroupRow {
  id: string;
  workspaceId: string;
  ownerId: string | null;
  name: string | null;
  lastSeq: string;
  lastMessageAt: Date | null;
  createdAt: Date;
}

interface GroupMemberRow extends GroupMember {
  conversationId: string;
}

/**
 * Group conversations in a workspace (KAN-107, ADR-0025). Any workspace
 * member creates one and becomes its owner; only members of the same
 * workspace may be added. Only the group's participants read it; the owner
 * changes its name and adds or removes members. Leaving or being removed takes
 * away access completely (conversation_members row deleted), so a member added
 * again sees the history. The owner's departure passes ownership to the
 * earliest remaining participant (by `conversation_members.created_at`, then
 * `user_id` for participants who joined together, e.g. at creation); the last
 * participant's departure deletes the conversation.
 *
 * Messages go through MessagesService; system messages about adding, leaving
 * and removal use the same mechanism as project channels. Room reconciliation
 * is the same as for every conversation and lives in ChannelsService
 * (`joinChannelRooms` / `leaveChannelRooms` work on accessible conversation
 * ids of any kind).
 */
@Injectable()
export class GroupsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly messages: MessagesService,
    private readonly rooms: RealtimeRooms,
    private readonly channels: ChannelsService,
  ) {}

  /** The current user's groups in the workspace, latest message first. */
  async findAll(userId: string, workspaceId: string): Promise<Group[]> {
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
        .select(groupColumns)
        .from(conversations)
        .innerJoin(
          conversationMembers,
          and(
            eq(conversationMembers.conversationId, conversations.id),
            eq(conversationMembers.userId, userId),
          ),
        )
        .where(
          and(
            eq(conversations.workspaceId, workspaceId),
            eq(conversations.kind, 'group'),
          ),
        )
        .orderBy(
          desc(
            sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`,
          ),
          asc(conversations.id),
        );
      const members = await listGroupMembers(
        tx,
        rows.map((row) => row.id),
      );
      const readStates = await loadConversationReadStates(
        tx,
        userId,
        rows.map((row) => row.id),
      );
      return rows.map((row) =>
        toGroup(
          row,
          membersOf(members, row.id),
          readStates.get(row.id) ?? emptyReadState(),
        ),
      );
    }, SNAPSHOT);
  }

  /** The group card; 404 for a non-member or a missing group. */
  async findOne(
    userId: string,
    workspaceId: string,
    groupId: string,
  ): Promise<Group> {
    return this.db.transaction(async (tx) => {
      const row = await findGroupForMember(tx, userId, workspaceId, groupId);
      if (!row) throw groupNotFound();
      const members = await listGroupMembers(tx, [groupId]);
      const readState =
        (await loadConversationReadStates(tx, userId, [groupId])).get(
          groupId,
        ) ?? emptyReadState();
      return toGroup(row, membersOf(members, groupId), readState);
    }, SNAPSHOT);
  }

  /**
   * Creates a group in one transaction: the creator is the owner and a
   * participant, `participantIds` are the other participants (all members of
   * the same workspace). No system messages are written on creation; they
   * appear when someone is added, leaves or is removed later.
   */
  async create(
    userId: string,
    workspaceId: string,
    body: CreateGroupRequest,
  ): Promise<Group> {
    if (body.participantIds.includes(userId)) throw creatorInParticipants();
    const participantIds = [userId, ...body.participantIds];
    const created = await this.db.transaction(async (tx) => {
      await lockMembership(tx, userId, workspaceId);
      const people = await tx
        .select({ userId: users.id, name: users.name })
        .from(workspaceMembers)
        .innerJoin(users, eq(users.id, workspaceMembers.userId))
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            inArray(workspaceMembers.userId, participantIds),
          ),
        );
      if (people.length !== participantIds.length) {
        throw new NotFoundException('Member not found');
      }
      const [row] = await tx
        .insert(conversations)
        .values({
          workspaceId,
          kind: 'group',
          name: normalizeGroupName(body.name),
          ownerId: userId,
        })
        .returning(groupColumns);
      const inserted = await tx
        .insert(conversationMembers)
        .values(
          participantIds.map((participantId) => ({
            conversationId: row.id,
            userId: participantId,
          })),
        )
        .returning({
          userId: conversationMembers.userId,
          createdAt: conversationMembers.createdAt,
        });
      const names = new Map(
        people.map((person) => [person.userId, person.name]),
      );
      const members = inserted
        .map((member) => ({
          userId: member.userId,
          name: names.get(member.userId) ?? '',
          joinedAt: member.createdAt.toISOString(),
        }))
        .sort(compareMembers);
      return toGroup(row, members, emptyReadState());
    });
    await Promise.all(
      participantIds.map((participantId) =>
        this.channels.joinChannelRooms(participantId, [created.id]),
      ),
    );
    return created;
  }

  /** The owner changes or clears the group's name. */
  async update(
    userId: string,
    workspaceId: string,
    groupId: string,
    body: UpdateGroupRequest,
  ): Promise<Group> {
    return this.db.transaction(async (tx) => {
      await lockMembership(tx, userId, workspaceId);
      const group = await lockGroupForMember(tx, userId, workspaceId, groupId);
      if (group.ownerId !== userId) throw notGroupOwner();
      const [row] = await tx
        .update(conversations)
        .set({ name: normalizeGroupName(body.name) })
        .where(eq(conversations.id, groupId))
        .returning(groupColumns);
      const members = await listGroupMembers(tx, [groupId]);
      const readState =
        (await loadConversationReadStates(tx, userId, [groupId])).get(
          groupId,
        ) ?? emptyReadState();
      return toGroup(row, membersOf(members, groupId), readState);
    });
  }

  /**
   * The owner adds a workspace member to the group: 404 when the user is not
   * in the workspace, 409 `already_group_member` when already in the group,
   * 409 `group_member_limit` when the group has 100 participants. Adds a
   * system message "X присоединился".
   */
  async addMember(
    actorId: string,
    workspaceId: string,
    groupId: string,
    targetId: string,
  ): Promise<GroupMember> {
    let member: GroupMember;
    let message: Message;
    try {
      const result = await this.db.transaction(async (tx) => {
        await lockMembership(tx, actorId, workspaceId);
        const group = await lockGroupForMember(
          tx,
          actorId,
          workspaceId,
          groupId,
        );
        if (group.ownerId !== actorId) throw notGroupOwner();
        const [target] = await tx
          .select({ userId: users.id, name: users.name })
          .from(workspaceMembers)
          .innerJoin(users, eq(users.id, workspaceMembers.userId))
          .where(
            and(
              eq(workspaceMembers.workspaceId, workspaceId),
              eq(workspaceMembers.userId, targetId),
            ),
          );
        if (!target) throw new NotFoundException('Member not found');
        const [existing] = await tx
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, groupId),
              eq(conversationMembers.userId, targetId),
            ),
          );
        if (existing) throw alreadyGroupMember();
        // The group row is locked above: count and insert cannot interleave
        // with another add, so the 100-participant limit holds.
        const current = await tx
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(eq(conversationMembers.conversationId, groupId));
        if (current.length >= GROUP_MAX_MEMBERS) throw groupMemberLimit();
        const [inserted] = await tx
          .insert(conversationMembers)
          .values({
            conversationId: groupId,
            userId: targetId,
            lastReadSeq: conversationLastReadSeqSubquery(groupId),
          })
          .returning({ createdAt: conversationMembers.createdAt });
        const systemMessage = await this.messages.addSystemMessage(
          tx,
          groupId,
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
      if (isUniqueViolation(err, 'conversation_members_pk')) {
        throw alreadyGroupMember();
      }
      throw err;
    }
    await this.channels.joinChannelRooms(targetId, [groupId]);
    this.rooms.emitNewMessage(groupId, message);
    return member;
  }

  /**
   * The owner removes another participant. Adds a system message, takes the
   * removed user's sockets out of the room and broadcasts to the rest.
   */
  async removeMember(
    actorId: string,
    workspaceId: string,
    groupId: string,
    targetId: string,
  ): Promise<void> {
    const message = await this.db.transaction(async (tx) => {
      await lockMembership(tx, actorId, workspaceId);
      const group = await lockGroupForMember(tx, actorId, workspaceId, groupId);
      if (group.ownerId !== actorId) throw notGroupOwner();
      if (targetId === actorId) {
        throw new BadRequestException(
          'The owner leaves the group with the leave endpoint',
        );
      }
      const [member] = await tx
        .select({ userId: conversationMembers.userId, name: users.name })
        .from(conversationMembers)
        .innerJoin(users, eq(users.id, conversationMembers.userId))
        .where(
          and(
            eq(conversationMembers.conversationId, groupId),
            eq(conversationMembers.userId, targetId),
          ),
        );
      if (!member) throw new NotFoundException('Group member not found');
      await tx
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, groupId),
            eq(conversationMembers.userId, targetId),
          ),
        );
      return this.messages.addSystemMessage(
        tx,
        groupId,
        `${member.name} исключён из группы`,
      );
    });
    await this.channels.leaveChannelRooms(targetId, [groupId]);
    this.rooms.emitNewMessage(groupId, message);
  }

  /**
   * Any participant leaves the group. When the owner leaves, ownership passes
   * to the earliest remaining participant, ordered by `created_at` then
   * `user_id` (participants inserted together at creation share a timestamp);
   * when the last participant leaves, the conversation is deleted (its
   * messages go with it by cascade). Adds a system message "X покинул группу"
   * when someone remains.
   */
  async leave(
    userId: string,
    workspaceId: string,
    groupId: string,
  ): Promise<void> {
    const result = await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        const group = await lockGroupForMember(
          tx,
          userId,
          workspaceId,
          groupId,
        );
        const [person] = await tx
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, userId));
        const remaining = await tx
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, groupId),
              ne(conversationMembers.userId, userId),
            ),
          )
          .orderBy(
            asc(conversationMembers.createdAt),
            asc(conversationMembers.userId),
          );
        await tx
          .delete(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, groupId),
              eq(conversationMembers.userId, userId),
            ),
          );
        if (remaining.length === 0) {
          await tx.delete(conversations).where(eq(conversations.id, groupId));
          return { message: undefined };
        }
        if (group.ownerId === userId) {
          await tx
            .update(conversations)
            .set({ ownerId: remaining[0].userId })
            .where(eq(conversations.id, groupId));
        }
        const message = await this.messages.addSystemMessage(
          tx,
          groupId,
          `${person.name} покинул группу`,
        );
        return { message };
      }),
    );
    await this.channels.leaveChannelRooms(userId, [groupId]);
    if (result.message) this.rooms.emitNewMessage(groupId, result.message);
  }

  /**
   * Removes a user leaving or being removed from the workspace from every
   * group of the workspace inside the caller's transaction; returns every
   * group whose room they could be in. Ownership passes to the earliest
   * remaining participant (ordered by `created_at` then `user_id`), and a group
   * left without participants is deleted. Like project channels (KAN-106), this
   * writes no system messages in each group. Call it before deleting the
   * workspace membership.
   */
  async removeFromWorkspaceGroups(
    tx: Transaction,
    workspaceId: string,
    userId: string,
  ): Promise<string[]> {
    const groups = await tx
      .select({ id: conversations.id, ownerId: conversations.ownerId })
      .from(conversations)
      .innerJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, conversations.id),
          eq(conversationMembers.userId, userId),
        ),
      )
      .where(
        and(
          eq(conversations.workspaceId, workspaceId),
          eq(conversations.kind, 'group'),
        ),
      );
    const groupIds = groups.map((group) => group.id);
    if (groupIds.length === 0) return [];
    await tx
      .delete(conversationMembers)
      .where(
        and(
          eq(conversationMembers.userId, userId),
          inArray(conversationMembers.conversationId, groupIds),
        ),
      );
    const remaining = await tx
      .select({
        conversationId: conversationMembers.conversationId,
        userId: conversationMembers.userId,
      })
      .from(conversationMembers)
      .where(inArray(conversationMembers.conversationId, groupIds))
      .orderBy(
        asc(conversationMembers.createdAt),
        asc(conversationMembers.userId),
      );
    const remainingByGroup = new Map<string, string[]>();
    for (const member of remaining) {
      const userIds = remainingByGroup.get(member.conversationId) ?? [];
      userIds.push(member.userId);
      remainingByGroup.set(member.conversationId, userIds);
    }
    const emptyGroupIds: string[] = [];
    for (const group of groups) {
      const rest = remainingByGroup.get(group.id) ?? [];
      if (rest.length === 0) {
        emptyGroupIds.push(group.id);
        continue;
      }
      if (group.ownerId === userId) {
        await tx
          .update(conversations)
          .set({ ownerId: rest[0] })
          .where(eq(conversations.id, group.id));
      }
    }
    if (emptyGroupIds.length > 0) {
      await tx
        .delete(conversations)
        .where(inArray(conversations.id, emptyGroupIds));
    }
    return groupIds;
  }
}

/**
 * The group the user may read: a group of this workspace where they are a
 * conversation member. A non-member gets undefined, the same as for a missing
 * group.
 */
async function findGroupForMember(
  db: Database | Transaction,
  userId: string,
  workspaceId: string,
  groupId: string,
): Promise<GroupRow | undefined> {
  const [row] = await db
    .select(groupColumns)
    .from(conversations)
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, conversations.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.userId, userId),
      ),
    )
    .where(
      and(
        eq(conversations.id, groupId),
        eq(conversations.workspaceId, workspaceId),
        eq(conversations.kind, 'group'),
      ),
    );
  return row;
}

/**
 * Locks the group row and returns it if the user is a participant; 404 for a
 * missing group or a non-member. Every change to a group starts with
 * lockMembership() and then this lock, so membership mutations of one group
 * (including the 100-participant limit and ownership transfer) run one at a
 * time.
 */
async function lockGroupForMember(
  tx: Transaction,
  userId: string,
  workspaceId: string,
  groupId: string,
): Promise<GroupRow> {
  const [row] = await tx
    .select({
      ...groupColumns,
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
        eq(conversations.id, groupId),
        eq(conversations.workspaceId, workspaceId),
        eq(conversations.kind, 'group'),
      ),
    )
    .for('update', { of: conversations });
  if (!row || row.memberUserId === null) throw groupNotFound();
  return row;
}

async function listGroupMembers(
  db: Database | Transaction,
  groupIds: readonly string[],
): Promise<GroupMemberRow[]> {
  if (groupIds.length === 0) return [];
  const rows = await db
    .select({
      conversationId: conversationMembers.conversationId,
      userId: conversationMembers.userId,
      name: users.name,
      joinedAt: conversationMembers.createdAt,
    })
    .from(conversationMembers)
    .innerJoin(users, eq(users.id, conversationMembers.userId))
    .where(inArray(conversationMembers.conversationId, [...groupIds]))
    .orderBy(
      asc(conversationMembers.createdAt),
      asc(conversationMembers.userId),
    );
  return rows.map((row) => ({
    conversationId: row.conversationId,
    userId: row.userId,
    name: row.name,
    joinedAt: row.joinedAt.toISOString(),
  }));
}

function membersOf(
  rows: readonly GroupMemberRow[],
  groupId: string,
): GroupMember[] {
  return rows
    .filter((row) => row.conversationId === groupId)
    .map(({ conversationId: _conversationId, ...member }) => member);
}

function toGroup(
  row: GroupRow,
  members: GroupMember[],
  readState: ConversationReadStateFields,
): Group {
  if (row.ownerId === null) {
    throw new Error('Group row is missing its owner');
  }
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    ownerId: row.ownerId,
    members,
    lastChangeSeq: row.lastSeq,
    ...readState,
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function normalizeGroupName(name: string | null | undefined): string | null {
  const trimmed = name?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function compareMembers(a: GroupMember, b: GroupMember): number {
  const byDate = a.joinedAt.localeCompare(b.joinedAt);
  return byDate !== 0 ? byDate : a.userId.localeCompare(b.userId);
}

function groupNotFound() {
  return new NotFoundException('Group not found');
}

function notGroupOwner() {
  return new ForbiddenException(
    'Only the group owner changes its name and members',
  );
}

function alreadyGroupMember() {
  return new ConflictException('The user is in the group already', {
    errorCode: 'already_group_member',
  });
}

function groupMemberLimit() {
  return new ConflictException('The group has 100 participants already', {
    errorCode: 'group_member_limit',
  });
}

function creatorInParticipants() {
  const body: ValidationErrorResponse = {
    statusCode: 400,
    message: 'Validation failed',
    error: 'Bad Request',
    errorCode: 'validation_failed',
    errors: [
      {
        path: 'participantIds',
        code: 'custom',
        message: 'Must not include the current user',
      },
    ],
  };
  return new BadRequestException(body);
}
