import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Message } from '@app/shared';
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';
import { describeDatabaseError } from '../database/database-error.js';
import type { Database, Transaction } from '../database/database.js';
import { isUniqueViolation } from '../database/constraint-violation.js';
import { findProjectAccess } from '../projects/project-access.js';
import {
  canCreateChannel,
  canManageClosedChannel,
} from '../projects/project-permissions.js';
import { projectMembers, projects } from '../projects/projects.table.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { chatRoom } from '../realtime/rooms.js';
import { tasks } from '../tasks/tasks.table.js';
import { users } from '../users/users.table.js';
import {
  lockMembership,
  lockWorkspace,
} from '../workspaces/workspace-locks.js';
import { findAccessibleConversationIds } from './conversation-access.js';
import {
  conversationLastReadSeqSubquery,
  emptyReadState,
  loadConversationReadStates,
  type ConversationReadStateFields,
} from './conversation-read.js';
import type {
  Channel,
  ChannelMember,
  CreateChannelRequest,
} from './conversations.schema.js';
import { conversationMembers, conversations } from './conversations.table.js';
import { MessagesService } from './messages.service.js';

/** The public channel every project starts with (KAN-106). */
export const DEFAULT_CHANNEL_NAME = 'Обсуждения';

// A read only snapshot: channel rows and their read states are read as of one
// moment, so lastReadSeq and the counters match lastChangeSeq (KAN-150).
const SNAPSHOT = {
  isolationLevel: 'repeatable read',
  accessMode: 'read only',
} as const;
/**
 * How long the startup backfill may wait for workspace locks and queries
 * before the API opens its HTTP port. It stays well inside the Compose
 * healthcheck (20 s start period + 6 × 10 s retries), and the rest is retried
 * in the background.
 */
export const BACKFILL_STARTUP_BUDGET_MS = 60_000;
/** Pause between background attempts after a failed startup backfill. */
export const BACKFILL_RETRY_MS = 30_000;
/** Pause before retrying channel room reconciliation after a failed re-check. */
export const ROOM_RECONCILE_RETRY_MS = 5_000;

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
export class ChannelsService implements OnModuleDestroy {
  private readonly logger = new Logger(ChannelsService.name);
  private retryTimer?: NodeJS.Timeout;
  private taskRetryTimer?: NodeJS.Timeout;
  private reconcileTimer?: NodeJS.Timeout;
  private readonly pendingReconciles = new Map<string, Set<string>>();
  private deferredBackfillWorkspaces: string[] = [];
  private deferredTaskBackfillWorkspaces: string[] = [];
  private destroyed = false;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly messages: MessagesService,
    private readonly rooms: RealtimeRooms,
  ) {}

  onModuleDestroy(): void {
    this.destroyed = true;
    this.clearBackfillRetry();
    this.clearTaskBackfillRetry();
    if (this.reconcileTimer) clearTimeout(this.reconcileTimer);
    this.reconcileTimer = undefined;
    this.pendingReconciles.clear();
    this.deferredBackfillWorkspaces = [];
    this.deferredTaskBackfillWorkspaces = [];
  }

  // The project channels API.

  /**
   * Channels of the project the caller may see: a Project Admin sees all
   * channels (a closed one they have not joined with `isMember: false`), a
   * Developer sees open channels and the closed ones they are in. 403 for a
   * workspace Owner or Admin who has not joined the project. Read only: the
   * missing default channel is filled at startup by `backfillDefaultChannels()`.
   */
  async findAll(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<Channel[]> {
    return this.db.transaction(async (tx) => {
      const { projectRole } = await findProjectAccess(
        tx,
        userId,
        workspaceId,
        projectId,
      );
      if (projectRole === null) {
        throw new ForbiddenException('Join the project to see its channels');
      }
      const rows = await this.selectChannels(
        tx,
        userId,
        projectId,
        projectRole,
      );
      const readStates = await loadConversationReadStates(
        tx,
        userId,
        rows.map((row) => row.id),
      );
      return rows.map((row) =>
        toChannel(
          row,
          row.memberUserId !== null || row.isPrivate === false,
          readStates.get(row.id) ?? emptyReadState(),
        ),
      );
    }, SNAPSHOT);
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
    return this.db.transaction(async (tx) => {
      const { projectRole } = await findProjectAccess(
        tx,
        userId,
        workspaceId,
        projectId,
      );
      if (projectRole === null) {
        throw new ForbiddenException('Join the project to see its channels');
      }
      const row = await this.findChannelWithMembership(
        tx,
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
      const readState =
        (await loadConversationReadStates(tx, userId, [channelId])).get(
          channelId,
        ) ?? emptyReadState();
      return toChannel(row, isMember, readState);
    }, SNAPSHOT);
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
        // The default name is reserved for the startup backfill: a closed
        // channel with it would take the shared unique name and keep the
        // project without the open default channel. The same lock workspace
        // row as the backfill makes the check and the backfill queue up.
        if (body.name.toLowerCase() === DEFAULT_CHANNEL_NAME.toLowerCase()) {
          throw new ConflictException(
            'A channel with this name is already in the project',
            { errorCode: 'channel_name_taken' },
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
        return toChannel(row, true, emptyReadState());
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
        await tx.insert(conversationMembers).values({
          conversationId: channelId,
          userId,
          lastReadSeq: conversationLastReadSeqSubquery(channelId),
        });
        const [person] = await tx
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, userId));
        const systemMessage = await this.messages.addSystemMessage(
          tx,
          channelId,
          `${person.name} присоединился`,
        );
        const updated = {
          ...row,
          lastSeq: systemMessage.seq,
          lastMessageAt: new Date(systemMessage.createdAt),
        };
        const readState =
          (await loadConversationReadStates(tx, userId, [channelId])).get(
            channelId,
          ) ?? emptyReadState();
        return {
          channel: toChannel(updated, true, readState),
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
          .values({
            conversationId: channelId,
            userId: targetId,
            lastReadSeq: conversationLastReadSeqSubquery(channelId),
          })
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
   * Startup backfill (KAN-106): creates «Обсуждения» for projects that have
   * none (a project created by the old API after the migration and before
   * this version took over) and adds project members missing from open
   * channels (a member the old API added in that window). Called from main.ts
   * before listening, so GET stays read-only (ADR-0013).
   *
   * Each workspace is handled in one transaction under its row lock — the
   * same lock every membership change takes first through lockMembership() —
   * so a project or member removed meanwhile cannot leave stale rows or
   * break the inserts. Missing members are inserted with INSERT … SELECT in
   * the database (no parameter limit). A restored default channel puts the
   * sockets of its project members into its room after the commit, like a
   * channel created normally, so open tabs on other instances receive its
   * messages without reconnecting. A failed workspace is logged and does not
   * stop startup or the other workspaces; failed or deferred workspaces are
   * retried in the background with a pause. Workspaces deferred by the budget
   * go first on the next attempt, so one held lock cannot starve the rest.
   * The startup attempt has a total budget covering discovery, every workspace
   * transaction and the post-commit room subscriptions: lock waits, statements
   * and transactions time out and roll back, and a client-side deadline
   * cancels a silent server too, instead of keeping the HTTP port closed.
   * Unfinished room checks go to the background reconciliation queue.
   */
  async backfillDefaultChannels(
    options: { budgetMs?: number } = {},
  ): Promise<void> {
    const budgetMs = options.budgetMs ?? BACKFILL_STARTUP_BUDGET_MS;
    this.clearBackfillRetry();
    let failed = false;
    try {
      const deadline = Date.now() + budgetMs;
      const defaultName = DEFAULT_CHANNEL_NAME.toLowerCase();
      const { missingDefaultWorkspaces, missingMemberWorkspaces } =
        await this.withTimeoutTransaction(deadline, async (tx) => {
          const missingDefaultWorkspaces = await tx
            .select({ workspaceId: projects.workspaceId })
            .from(projects)
            .leftJoin(
              conversations,
              and(
                eq(conversations.projectId, projects.id),
                eq(conversations.kind, 'channel'),
                eq(conversations.isPrivate, false),
                sql`lower(${conversations.name}) = ${defaultName}`,
              ),
            )
            .where(isNull(conversations.id))
            .groupBy(projects.workspaceId);
          const missingMemberWorkspaces = await tx
            .select({ workspaceId: conversations.workspaceId })
            .from(conversations)
            .innerJoin(
              projectMembers,
              and(
                eq(projectMembers.projectId, conversations.projectId),
                eq(projectMembers.workspaceId, conversations.workspaceId),
              ),
            )
            .leftJoin(
              conversationMembers,
              and(
                eq(conversationMembers.conversationId, conversations.id),
                eq(conversationMembers.userId, projectMembers.userId),
              ),
            )
            .where(
              and(
                eq(conversations.kind, 'channel'),
                eq(conversations.isPrivate, false),
                isNull(conversationMembers.userId),
              ),
            )
            .groupBy(conversations.workspaceId);
          return { missingDefaultWorkspaces, missingMemberWorkspaces };
        });
      const discoveredIds = [
        ...new Set([
          ...missingDefaultWorkspaces.map((row) => row.workspaceId),
          ...missingMemberWorkspaces.map((row) => row.workspaceId),
        ]),
      ];
      const discoveredSet = new Set(discoveredIds);
      const deferredFirst = this.deferredBackfillWorkspaces.filter((id) =>
        discoveredSet.has(id),
      );
      const deferredSet = new Set(deferredFirst);
      const workspaceIds = [
        ...deferredFirst,
        ...discoveredIds.filter((id) => !deferredSet.has(id)),
      ];
      const skipped: string[] = [];
      for (const [index, workspaceId] of workspaceIds.entries()) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          failed = true;
          skipped.push(...workspaceIds.slice(index));
          this.logger.warn(
            `Deferring channel backfill of ${workspaceIds.length - index} workspace(s): ` +
              `the ${budgetMs / 1000} s startup budget is exhausted`,
          );
          break;
        }
        try {
          const restored = await this.withTimeoutTransaction(
            deadline,
            async (
              tx,
            ): Promise<
              { projectId: string; channelId: string; userIds: string[] }[]
            > => {
              const workspace = await lockWorkspace(tx, workspaceId);
              if (!workspace) return [];
              const missingProjects = await tx
                .select({ id: projects.id })
                .from(projects)
                .leftJoin(
                  conversations,
                  and(
                    eq(conversations.projectId, projects.id),
                    eq(conversations.kind, 'channel'),
                    eq(conversations.isPrivate, false),
                    sql`lower(${conversations.name}) = ${defaultName}`,
                  ),
                )
                .where(
                  and(
                    eq(projects.workspaceId, workspaceId),
                    isNull(conversations.id),
                  ),
                );
              const created: { projectId: string; channelId: string }[] = [];
              for (const project of missingProjects) {
                const [channel] = await tx
                  .insert(conversations)
                  .values({
                    workspaceId,
                    kind: 'channel',
                    projectId: project.id,
                    name: DEFAULT_CHANNEL_NAME,
                    isPrivate: false,
                  })
                  .onConflictDoNothing()
                  .returning({ id: conversations.id });
                if (channel) {
                  created.push({
                    projectId: project.id,
                    channelId: channel.id,
                  });
                  continue;
                }
                // Another instance created it, or a closed channel already has
                // the name (channels share the namespace in a project).
                const [existing] = await tx
                  .select({ id: conversations.id })
                  .from(conversations)
                  .where(
                    and(
                      eq(conversations.projectId, project.id),
                      eq(conversations.kind, 'channel'),
                      eq(conversations.isPrivate, false),
                      sql`lower(${conversations.name}) = ${defaultName}`,
                    ),
                  );
                if (!existing) {
                  this.logger.warn(
                    `Project ${project.id} has no open default channel: the name is taken by a closed channel`,
                  );
                }
              }
              await tx
                .insert(conversationMembers)
                .select((qb) =>
                  qb
                    .select({
                      conversationId: conversations.id,
                      userId: projectMembers.userId,
                      lastReadSeq: conversations.lastSeq,
                    })
                    .from(conversations)
                    .innerJoin(
                      projectMembers,
                      and(
                        eq(projectMembers.projectId, conversations.projectId),
                        eq(
                          projectMembers.workspaceId,
                          conversations.workspaceId,
                        ),
                      ),
                    )
                    .leftJoin(
                      conversationMembers,
                      and(
                        eq(
                          conversationMembers.conversationId,
                          conversations.id,
                        ),
                        eq(conversationMembers.userId, projectMembers.userId),
                      ),
                    )
                    .where(
                      and(
                        eq(conversations.workspaceId, workspaceId),
                        eq(conversations.kind, 'channel'),
                        eq(conversations.isPrivate, false),
                        isNull(conversationMembers.userId),
                      ),
                    )
                    // Lock the channel row while taking its last_seq, so an
                    // in-flight message send commits first and is not
                    // immediately unread for the new member (KAN-150).
                    .for('update', { of: conversations }),
                )
                .onConflictDoNothing();
              if (created.length === 0) return [];
              const members = await tx
                .select({
                  projectId: projectMembers.projectId,
                  userId: projectMembers.userId,
                })
                .from(projectMembers)
                .where(
                  inArray(
                    projectMembers.projectId,
                    created.map((item) => item.projectId),
                  ),
                );
              const membersByProject = new Map<string, string[]>();
              for (const member of members) {
                const userIds = membersByProject.get(member.projectId) ?? [];
                userIds.push(member.userId);
                membersByProject.set(member.projectId, userIds);
              }
              return created.map((item) => ({
                ...item,
                userIds: membersByProject.get(item.projectId) ?? [],
              }));
            },
          );
          for (const item of restored) {
            await this.joinProjectChannelRooms(
              item.projectId,
              item.channelId,
              item.userIds,
              deadline,
            );
          }
        } catch (err) {
          failed = true;
          this.logger.error(
            `Could not backfill channels of workspace ${workspaceId}: ${describeDatabaseError(err)}`,
          );
        }
      }
      this.deferredBackfillWorkspaces = skipped;
    } catch (err) {
      failed = true;
      throw err;
    } finally {
      if (failed) this.scheduleBackfillRetry();
    }
  }

  private scheduleBackfillRetry(): void {
    if (this.destroyed || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.backfillDefaultChannels().catch((err: unknown) => {
        this.logger.error(
          `Could not backfill project channels: ${describeDatabaseError(err)}`,
        );
      });
    }, BACKFILL_RETRY_MS);
    this.retryTimer.unref();
  }

  private clearBackfillRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  /**
   * Startup backfill (KAN-174): creates task discussions for tasks the old API
   * created after the migration and before switching to this version, and
   * adds missing project members to every task discussion (including the
   * rows the migration created before the window). Called from main.ts after
   * app.init() and before listening, with the same workspace locks, startup
   * budget, background retry and room subscriptions as the default-channel
   * backfill. GET stays read-only; a failed workspace does not stop startup
   * or the others.
   */
  async backfillTaskDiscussions(
    options: { budgetMs?: number } = {},
  ): Promise<void> {
    const budgetMs = options.budgetMs ?? BACKFILL_STARTUP_BUDGET_MS;
    this.clearTaskBackfillRetry();
    let failed = false;
    try {
      const deadline = Date.now() + budgetMs;
      const { missingDiscussionWorkspaces, missingMemberWorkspaces } =
        await this.withTimeoutTransaction(deadline, async (tx) => {
          const missingDiscussionWorkspaces = await tx
            .select({ workspaceId: projects.workspaceId })
            .from(tasks)
            .innerJoin(projects, eq(projects.id, tasks.projectId))
            .leftJoin(
              conversations,
              and(
                eq(conversations.taskId, tasks.id),
                eq(conversations.kind, 'task'),
              ),
            )
            .where(isNull(conversations.id))
            .groupBy(projects.workspaceId);
          const missingMemberWorkspaces = await tx
            .select({ workspaceId: conversations.workspaceId })
            .from(conversations)
            .innerJoin(
              projectMembers,
              and(
                eq(projectMembers.projectId, conversations.projectId),
                eq(projectMembers.workspaceId, conversations.workspaceId),
              ),
            )
            .leftJoin(
              conversationMembers,
              and(
                eq(conversationMembers.conversationId, conversations.id),
                eq(conversationMembers.userId, projectMembers.userId),
              ),
            )
            .where(
              and(
                eq(conversations.kind, 'task'),
                isNull(conversationMembers.userId),
              ),
            )
            .groupBy(conversations.workspaceId);
          return { missingDiscussionWorkspaces, missingMemberWorkspaces };
        });
      const discoveredIds = [
        ...new Set([
          ...missingDiscussionWorkspaces.map((row) => row.workspaceId),
          ...missingMemberWorkspaces.map((row) => row.workspaceId),
        ]),
      ];
      const discoveredSet = new Set(discoveredIds);
      const deferredFirst = this.deferredTaskBackfillWorkspaces.filter((id) =>
        discoveredSet.has(id),
      );
      const deferredSet = new Set(deferredFirst);
      const workspaceIds = [
        ...deferredFirst,
        ...discoveredIds.filter((id) => !deferredSet.has(id)),
      ];
      const skipped: string[] = [];
      for (const [index, workspaceId] of workspaceIds.entries()) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          failed = true;
          skipped.push(...workspaceIds.slice(index));
          this.logger.warn(
            `Deferring task discussion backfill of ${workspaceIds.length - index} workspace(s): ` +
              `the ${budgetMs / 1000} s startup budget is exhausted`,
          );
          break;
        }
        // Remember the discussions as soon as the transaction callback has
        // prepared them: if the client deadline rejects while COMMIT still
        // succeeds on the server, a background retry finds no missing rows,
        // so their sockets must go through reconciliation instead.
        let attempted: {
          projectId: string;
          conversationId: string;
          userIds: string[];
        }[] = [];
        try {
          const created = await this.withTimeoutTransaction(
            deadline,
            async (
              tx,
            ): Promise<
              { projectId: string; conversationId: string; userIds: string[] }[]
            > => {
              const workspace = await lockWorkspace(tx, workspaceId);
              if (!workspace) return [];
              const missingTasks = await tx
                .select({ id: tasks.id, projectId: tasks.projectId })
                .from(tasks)
                .innerJoin(projects, eq(projects.id, tasks.projectId))
                .leftJoin(
                  conversations,
                  and(
                    eq(conversations.taskId, tasks.id),
                    eq(conversations.kind, 'task'),
                  ),
                )
                .where(
                  and(
                    eq(projects.workspaceId, workspaceId),
                    isNull(conversations.id),
                  ),
                );
              const created: { projectId: string; conversationId: string }[] =
                [];
              for (const task of missingTasks) {
                const [discussion] = await tx
                  .insert(conversations)
                  .values({
                    workspaceId,
                    kind: 'task',
                    projectId: task.projectId,
                    taskId: task.id,
                  })
                  .onConflictDoNothing()
                  .returning({ id: conversations.id });
                if (discussion) {
                  created.push({
                    projectId: task.projectId,
                    conversationId: discussion.id,
                  });
                }
              }
              await tx
                .insert(conversationMembers)
                .select((qb) =>
                  qb
                    .select({
                      conversationId: conversations.id,
                      userId: projectMembers.userId,
                      lastReadSeq: conversations.lastSeq,
                    })
                    .from(conversations)
                    .innerJoin(
                      projectMembers,
                      and(
                        eq(projectMembers.projectId, conversations.projectId),
                        eq(
                          projectMembers.workspaceId,
                          conversations.workspaceId,
                        ),
                      ),
                    )
                    .leftJoin(
                      conversationMembers,
                      and(
                        eq(
                          conversationMembers.conversationId,
                          conversations.id,
                        ),
                        eq(conversationMembers.userId, projectMembers.userId),
                      ),
                    )
                    .where(
                      and(
                        eq(conversations.workspaceId, workspaceId),
                        eq(conversations.kind, 'task'),
                        isNull(conversationMembers.userId),
                      ),
                    )
                    .orderBy(asc(conversations.id))
                    // Lock the discussion row while taking its last_seq, so
                    // an in-flight message send commits first and is not
                    // immediately unread for the new member (KAN-150).
                    .for('update', { of: conversations }),
                )
                .onConflictDoNothing();
              if (created.length === 0) return [];
              const members = await tx
                .select({
                  projectId: projectMembers.projectId,
                  userId: projectMembers.userId,
                })
                .from(projectMembers)
                .where(
                  inArray(
                    projectMembers.projectId,
                    created.map((item) => item.projectId),
                  ),
                );
              const membersByProject = new Map<string, string[]>();
              for (const member of members) {
                const userIds = membersByProject.get(member.projectId) ?? [];
                userIds.push(member.userId);
                membersByProject.set(member.projectId, userIds);
              }
              const result = created.map((item) => ({
                ...item,
                userIds: membersByProject.get(item.projectId) ?? [],
              }));
              attempted = result;
              return result;
            },
          );
          attempted = [];
          for (const item of created) {
            await this.joinProjectChannelRooms(
              item.projectId,
              item.conversationId,
              item.userIds,
              deadline,
            );
          }
        } catch (err) {
          failed = true;
          for (const item of attempted) {
            for (const userId of item.userIds) {
              this.queueRoomReconciliation(userId, [item.conversationId]);
            }
          }
          this.logger.error(
            `Could not backfill task discussions of workspace ${workspaceId}: ${describeDatabaseError(err)}`,
          );
        }
      }
      this.deferredTaskBackfillWorkspaces = skipped;
    } catch (err) {
      failed = true;
      throw err;
    } finally {
      if (failed) this.scheduleTaskBackfillRetry();
    }
  }

  private scheduleTaskBackfillRetry(): void {
    if (this.destroyed || this.taskRetryTimer) return;
    this.taskRetryTimer = setTimeout(() => {
      this.taskRetryTimer = undefined;
      void this.backfillTaskDiscussions().catch((err: unknown) => {
        this.logger.error(
          `Could not backfill task discussions: ${describeDatabaseError(err)}`,
        );
      });
    }, BACKFILL_RETRY_MS);
    this.taskRetryTimer.unref();
  }

  private clearTaskBackfillRetry(): void {
    if (this.taskRetryTimer) clearTimeout(this.taskRetryTimer);
    this.taskRetryTimer = undefined;
  }

  /**
   * Adds a new project member to every open channel of the project and every
   * task discussion of the project inside the caller's transaction; returns
   * those conversation ids so their sockets can join the rooms after the
   * commit (KAN-174: task discussions follow project membership too).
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
          or(
            and(
              eq(conversations.kind, 'channel'),
              eq(conversations.isPrivate, false),
            ),
            eq(conversations.kind, 'task'),
          ),
        ),
      )
      // Each insert locks its conversation row while reading last_seq; keep
      // the lock order deterministic (KAN-150).
      .orderBy(asc(conversations.id));
    if (channels.length === 0) return [];
    await tx
      .insert(conversationMembers)
      .values(
        channels.map((channel) => ({
          conversationId: channel.id,
          userId,
          lastReadSeq: conversationLastReadSeqSubquery(channel.id),
        })),
      )
      .onConflictDoNothing();
    return channels.map((channel) => channel.id);
  }

  /**
   * Removes the user from every channel of the project and every task
   * discussion of the project inside the caller's transaction; returns every
   * conversation whose room they could be in: all open channels and task
   * discussions of the project and the closed channels they are a member of.
   * Open channels and task discussions follow project membership, not
   * conversation_members rows: a member added by the old API after the
   * migration may have no row there.
   */
  async removeFromProjectChannels(
    tx: Transaction,
    projectId: string,
    userId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ conversationId: conversations.id })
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
          or(
            and(
              eq(conversations.kind, 'channel'),
              or(
                eq(conversations.isPrivate, false),
                isNotNull(conversationMembers.userId),
              ),
            ),
            eq(conversations.kind, 'task'),
          ),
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
   * Removes the user from every channel of the workspace and every task
   * discussion of their projects inside the caller's transaction; returns
   * every conversation whose room they could be in: all open channels and
   * task discussions of their projects and the closed channels they are a
   * member of. Call it before deleting the workspace membership:
   * project_members still has their projects then (it cascades with
   * workspace_members).
   */
  async removeFromWorkspaceChannels(
    tx: Transaction,
    workspaceId: string,
    userId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ conversationId: conversations.id })
      .from(conversations)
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
          eq(projectMembers.workspaceId, conversations.workspaceId),
          eq(projectMembers.userId, userId),
        ),
      )
      .where(
        and(
          eq(conversations.workspaceId, workspaceId),
          or(
            and(
              eq(conversations.kind, 'channel'),
              or(
                and(
                  eq(conversations.isPrivate, false),
                  isNotNull(projectMembers.userId),
                ),
                isNotNull(conversationMembers.userId),
              ),
            ),
            and(
              eq(conversations.kind, 'task'),
              or(
                isNotNull(projectMembers.userId),
                isNotNull(conversationMembers.userId),
              ),
            ),
          ),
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
   * Puts the user's sockets into the rooms of these channels only after a
   * fresh access check, then checks again and leaves the ones lost in the
   * meantime (ADR-0020). Checking before joining keeps a delayed subscription
   * started after a removal from adding the excluded user to the room at all;
   * a removal between the check and the join is caught by the second check,
   * which takes the sockets out again (they may be in the room briefly). The
   * compensating leave goes through `leaveChannelRooms()`, which re-checks
   * access again: another membership added meanwhile must not lose the room to
   * a stale leave. With `deadline`, the reads share the startup backfill
   * budget. Never rejects: the membership change is already committed.
   */
  async joinChannelRooms(
    userId: string,
    channelIds: readonly string[],
    deadline?: number,
  ): Promise<void> {
    if (channelIds.length === 0) return;
    let joined: string[] = [];
    try {
      const accessible = new Set(
        await this.readAccessibleIds(userId, deadline),
      );
      const allowed = channelIds.filter((channelId) =>
        accessible.has(channelId),
      );
      if (allowed.length === 0) return;
      this.rooms.join([userId], allowed.map(chatRoom));
      joined = allowed;
      const still = new Set(await this.readAccessibleIds(userId, deadline));
      const lostIds = allowed.filter((channelId) => !still.has(channelId));
      if (lostIds.length > 0) {
        await this.leaveChannelRooms(userId, lostIds, deadline);
      }
    } catch (err) {
      // Fail closed: leave only the rooms joined here when the re-check
      // failed. If the check before joining failed, nothing was joined.
      if (joined.length > 0) {
        this.rooms.leave(userId, joined.map(chatRoom));
      }
      this.logger.error(
        `Could not re-check the channel rooms of a member: ${describeDatabaseError(err)}`,
      );
      this.queueRoomReconciliation(userId, channelIds);
    }
  }

  /**
   * Takes the user's sockets out of these channel rooms, then checks the
   * current access and restores the rooms of the channels the user has access
   * to again. A late leave after a removal must not cancel a new membership:
   * e.g. removal from the workspace, then a new invitation and a fresh join.
   * Restoration uses `joinChannelRooms()`, which checks access before joining
   * and again after. With `deadline`, the reads share the startup backfill
   * budget. Never rejects: the membership change is already committed.
   */
  async leaveChannelRooms(
    userId: string,
    channelIds: readonly string[],
    deadline?: number,
  ): Promise<void> {
    if (channelIds.length === 0) return;
    this.rooms.leave(userId, channelIds.map(chatRoom));
    try {
      const accessible = new Set(
        await this.readAccessibleIds(userId, deadline),
      );
      const restoredIds = channelIds.filter((id) => accessible.has(id));
      if (restoredIds.length > 0) {
        await this.joinChannelRooms(userId, restoredIds, deadline);
      }
    } catch (err) {
      // Fail closed: the sockets are out already; retry the check in the
      // background so a restored membership gets its rooms back.
      this.logger.error(
        `Could not re-check the channel rooms of a removed member: ${describeDatabaseError(err)}`,
      );
      this.queueRoomReconciliation(userId, channelIds);
    }
  }

  /**
   * Takes every socket out of a conversation room on every instance. Used
   * when a task and its discussion are deleted (KAN-174): the conversation
   * row no longer exists, so no room membership is valid.
   */
  clearConversationRoom(conversationId: string): void {
    this.rooms.clearRoom(chatRoom(conversationId));
  }

  // Internals.

  /**
   * Puts the sockets of these project members into a conversation's room only
   * after a fresh membership check, then checks again and takes out the ones
   * removed in the meantime (ADR-0020). The compensating leave goes through
   * `leaveChannelRooms()` so a membership restored meanwhile keeps its room.
   * Used after creating an open channel and its project's default channel.
   * With `deadline`, the reads share the startup backfill budget. Never
   * rejects: the commit has happened.
   */
  async joinProjectChannelRooms(
    projectId: string,
    channelId: string,
    userIds: readonly string[],
    deadline?: number,
  ): Promise<void> {
    if (userIds.length === 0) return;
    const rooms = [chatRoom(channelId)];
    let joined: string[] = [];
    try {
      const still = new Set(
        await this.projectMemberIds(projectId, userIds, deadline),
      );
      const allowed = userIds.filter((userId) => still.has(userId));
      if (allowed.length === 0) return;
      this.rooms.join(allowed, rooms);
      joined = allowed;
      const after = new Set(
        await this.projectMemberIds(projectId, allowed, deadline),
      );
      const removed = allowed.filter((userId) => !after.has(userId));
      // Take every removed socket out before any re-check waits on the
      // database, so the last one does not stay in the room meanwhile.
      for (const userId of removed) this.rooms.leave(userId, rooms);
      for (const userId of removed) {
        await this.leaveChannelRooms(userId, [channelId], deadline);
      }
    } catch (err) {
      // Fail closed: leave the rooms joined here when the membership re-check
      // failed. If the check before joining failed, nothing was joined.
      for (const userId of joined) this.rooms.leave(userId, rooms);
      this.logger.error(
        `Could not re-check the channel rooms of project members: ${describeDatabaseError(err)}`,
      );
      for (const userId of userIds) {
        this.queueRoomReconciliation(userId, [channelId]);
      }
    }
  }

  /**
   * Remembers sockets whose rooms need another check after a failed database
   * read, and retries with a pause: a re-check that failed during a membership
   * change must not leave a user without a room until they reconnect.
   */
  private queueRoomReconciliation(
    userId: string,
    channelIds: readonly string[],
  ): void {
    if (this.destroyed || channelIds.length === 0) return;
    const pending = this.pendingReconciles.get(userId) ?? new Set<string>();
    for (const channelId of channelIds) pending.add(channelId);
    this.pendingReconciles.set(userId, pending);
    if (this.reconcileTimer) return;
    this.reconcileTimer = setTimeout(() => {
      this.reconcileTimer = undefined;
      void this.reconcileRooms();
    }, ROOM_RECONCILE_RETRY_MS);
    this.reconcileTimer.unref();
  }

  private async reconcileRooms(): Promise<void> {
    const pending = [...this.pendingReconciles.entries()];
    this.pendingReconciles.clear();
    for (const [userId, channelIds] of pending) {
      try {
        const accessible = new Set(await this.readAccessibleIds(userId));
        const lost = [...channelIds].filter((id) => !accessible.has(id));
        const restored = [...channelIds].filter((id) => accessible.has(id));
        // Both paths re-check access themselves: the read above may be stale
        // by the time a leave or join is applied.
        if (lost.length > 0) {
          await this.leaveChannelRooms(userId, lost);
        }
        if (restored.length > 0) {
          await this.joinChannelRooms(userId, restored);
        }
      } catch (err) {
        this.logger.error(
          `Could not re-check the channel rooms of a member: ${describeDatabaseError(err)}`,
        );
        this.queueRoomReconciliation(userId, [...channelIds]);
      }
    }
  }

  /**
   * One transaction whose lock, statement and total time stay within the
   * startup backfill budget (PostgreSQL 18: `transaction_timeout`),
   * rolling back on timeout. If PostgreSQL stops answering altogether, the
   * client-side deadline destroys the connection and lets startup continue;
   * it also bounds time spent waiting for a free pool client.
   */
  private async withTimeoutTransaction<T>(
    deadline: number,
    run: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    const pool = (this.db as { $client?: Pool }).$client;
    if (!pool || typeof pool.connect !== 'function') {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw backfillBudgetExhausted();
      return this.withDeadline(remaining, () =>
        this.db.transaction((tx) => this.runWithTimeouts(tx, remaining, run)),
      );
    }
    const client = await this.acquirePoolClient(pool, deadline);
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      client.release();
      throw backfillBudgetExhausted();
    }
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (err: unknown, value?: T) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (err !== undefined) {
          // Destroy the connection on failure/timeout: a query cancelled
          // client-side may still be waiting for the server, and the pool
          // must not hand that session to another request.
          client.release(
            err instanceof Error ? err : new Error(describeDatabaseError(err)),
          );
          reject(err);
        } else {
          client.release();
          resolve(value as T);
        }
      };
      timer = setTimeout(() => finish(backfillBudgetExhausted()), remaining);
      let transaction: Promise<T>;
      try {
        transaction = drizzle({ client }).transaction((tx) =>
          this.runWithTimeouts(tx, remaining, run),
        );
      } catch (err) {
        finish(err);
        return;
      }
      void transaction.then(
        (value) => finish(undefined, value),
        (err: unknown) => finish(err),
      );
    });
  }

  private async runWithTimeouts<T>(
    tx: Transaction,
    remaining: number,
    run: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    const timeout = `${remaining}ms`;
    await tx.execute(
      sql`select set_config('lock_timeout', ${timeout}, true), set_config('statement_timeout', ${timeout}, true), set_config('transaction_timeout', ${timeout}, true)`,
    );
    return run(tx);
  }

  private async acquirePoolClient(
    pool: Pool,
    deadline: number,
  ): Promise<PoolClient> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw backfillBudgetExhausted();
    const pending = pool.connect();
    return new Promise<PoolClient>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(backfillBudgetExhausted());
      }, remaining);
      void pending.then(
        (client) => {
          if (settled) {
            client.release();
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(client);
        },
        (err: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  private async withDeadline<T>(
    remaining: number,
    start: () => Promise<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (err: unknown, value?: T) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (err !== undefined) reject(err);
        else resolve(value as T);
      };
      timer = setTimeout(() => finish(backfillBudgetExhausted()), remaining);
      let pending: Promise<T>;
      try {
        pending = start();
      } catch (err) {
        finish(err);
        return;
      }
      void pending.then(
        (value) => finish(undefined, value),
        (err: unknown) => finish(err),
      );
    });
  }

  private async readAccessibleIds(
    userId: string,
    deadline?: number,
  ): Promise<string[]> {
    if (deadline === undefined) {
      return findAccessibleConversationIds(this.db, userId);
    }
    return this.withTimeoutTransaction(deadline, (tx) =>
      findAccessibleConversationIds(tx, userId),
    );
  }

  private async projectMemberIds(
    projectId: string,
    userIds: readonly string[],
    deadline?: number,
  ): Promise<string[]> {
    const query = async (db: Database | Transaction) =>
      db
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, projectId),
            inArray(projectMembers.userId, [...userIds]),
          ),
        );
    const rows =
      deadline === undefined
        ? await query(this.db)
        : await this.withTimeoutTransaction(deadline, (tx) => query(tx));
    return rows.map((row) => row.userId);
  }

  private async selectChannels(
    db: Database | Transaction,
    userId: string,
    projectId: string,
    projectRole: 'project_admin' | 'developer',
  ): Promise<ChannelWithMemberRow[]> {
    return db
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

function toChannel(
  row: ChannelRow,
  isMember: boolean,
  readState: ConversationReadStateFields,
): Channel {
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
    ...readState,
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function backfillBudgetExhausted() {
  return new Error('Startup backfill budget is exhausted');
}

function channelNotFound() {
  return new NotFoundException('Channel not found');
}

function publicChannelMembersException() {
  return new BadRequestException('Only a closed channel has managed members');
}
