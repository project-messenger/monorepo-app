import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { accessibilityFilter } from '../conversations/conversation-access.js';
import {
  conversationMembers,
  conversations,
  messages,
} from '../conversations/conversations.table.js';
import type { Database } from '../database/database.js';
import { projectMembers } from '../projects/projects.table.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { users } from '../users/users.table.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import {
  workspaceInvitations,
  workspaces,
} from '../workspaces/workspaces.table.js';
import type { Notification, NotificationRead } from './notifications.schema.js';
import { notifications } from './notifications.table.js';

interface NotificationRow {
  id: string;
  type: 'workspace_invitation' | 'mention' | 'reply' | 'thread_reply';
  invitationId: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  conversationId: string | null;
  messageId: string | null;
  rootMessageId: string | null;
  authorId: string | null;
  authorName: string | null;
  createdAt: Date;
  readAt: Date | null;
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly realtime: RealtimeRooms,
  ) {}

  async findMine(userId: string): Promise<Notification[]> {
    const rows = await this.db
      .select({
        id: notifications.id,
        type: notifications.type,
        invitationId: notifications.invitationId,
        workspaceId: workspaces.id,
        workspaceName: workspaces.name,
        conversationId: notifications.conversationId,
        messageId: notifications.messageId,
        rootMessageId: messages.parentId,
        authorId: users.id,
        authorName: users.name,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .leftJoin(
        workspaceInvitations,
        eq(workspaceInvitations.id, notifications.invitationId),
      )
      .leftJoin(workspaces, eq(workspaces.id, workspaceInvitations.workspaceId))
      .leftJoin(users, eq(users.id, notifications.actorId))
      .leftJoin(
        conversations,
        eq(conversations.id, notifications.conversationId),
      )
      .leftJoin(
        messages,
        and(
          eq(messages.conversationId, notifications.conversationId),
          eq(messages.id, notifications.messageId),
        ),
      )
      .leftJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, conversations.workspaceId),
          eq(workspaceMembers.userId, notifications.recipientId),
        ),
      )
      .leftJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, conversations.id),
          eq(conversationMembers.userId, notifications.recipientId),
        ),
      )
      .leftJoin(
        projectMembers,
        and(
          eq(projectMembers.projectId, conversations.projectId),
          eq(projectMembers.userId, notifications.recipientId),
        ),
      )
      .where(
        and(
          eq(notifications.recipientId, userId),
          or(
            eq(notifications.type, 'workspace_invitation'),
            // A mention, reply or thread_reply notification is listed only
            // while its recipient may still read the conversation: losing
            // access to a closed channel or the workspace hides it (KAN-154,
            // KAN-158, KAN-168).
            and(
              inArray(notifications.type, ['mention', 'reply', 'thread_reply']),
              accessibilityFilter(notifications.recipientId),
            ),
          ),
        ),
      )
      .orderBy(desc(notifications.createdAt), desc(notifications.id));

    return rows.map(toNotification);
  }

  async markRead(userId: string, id: string): Promise<NotificationRead> {
    const owned = and(
      eq(notifications.id, id),
      eq(notifications.recipientId, userId),
    );
    const [updated] = await this.db
      .update(notifications)
      .set({ readAt: sql`now()` })
      .where(and(owned, isNull(notifications.readAt)))
      .returning({
        id: notifications.id,
        type: notifications.type,
        invitationId: notifications.invitationId,
        conversationId: notifications.conversationId,
        messageId: notifications.messageId,
        rootMessageId: sql<
          string | null
        >`(select ${messages.parentId} from ${messages} where ${messages.id} = ${notifications.messageId} and ${messages.conversationId} = ${notifications.conversationId})`,
        readAt: notifications.readAt,
      });
    if (updated?.readAt) {
      const change = { kind: 'read' as const, notificationId: updated.id };
      if (updated.type === 'workspace_invitation') {
        if (updated.invitationId) {
          this.realtime.emitNotificationChanged(userId, {
            ...change,
            type: 'workspace_invitation',
            invitationId: updated.invitationId,
          });
        }
      } else if (updated.conversationId && updated.messageId) {
        if (updated.type === 'mention' || updated.type === 'reply') {
          this.realtime.emitNotificationChanged(userId, {
            ...change,
            type: updated.type,
            conversationId: updated.conversationId,
            messageId: updated.messageId,
            rootMessageId: updated.rootMessageId ?? null,
          });
        } else if (
          updated.type === 'thread_reply' &&
          updated.rootMessageId !== null
        ) {
          this.realtime.emitNotificationChanged(userId, {
            ...change,
            type: 'thread_reply',
            conversationId: updated.conversationId,
            messageId: updated.messageId,
            rootMessageId: updated.rootMessageId,
          });
        }
      }
      return { id, readAt: updated.readAt.toISOString() };
    }
    const [existing] = await this.db
      .select({ readAt: notifications.readAt })
      .from(notifications)
      .where(owned);
    if (!existing?.readAt)
      throw new NotFoundException('Notification not found');
    return { id, readAt: existing.readAt.toISOString() };
  }
}

function toNotification(row: NotificationRow): Notification {
  const base = {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  };
  if (row.type === 'workspace_invitation') {
    if (
      row.invitationId === null ||
      row.workspaceId === null ||
      row.workspaceName === null
    ) {
      throw new Error('Invalid invitation notification row');
    }
    return {
      ...base,
      type: 'workspace_invitation',
      data: {
        invitationId: row.invitationId,
        workspace: { id: row.workspaceId, name: row.workspaceName },
      },
    };
  }
  if (row.conversationId === null || row.messageId === null) {
    throw new Error(`Invalid ${row.type} notification row`);
  }
  if (row.type === 'mention' || row.type === 'reply') {
    if (row.authorId === null || row.authorName === null) {
      throw new Error(`Invalid ${row.type} notification row`);
    }
    return row.type === 'mention'
      ? {
          ...base,
          type: 'mention',
          data: {
            conversationId: row.conversationId,
            messageId: row.messageId,
            rootMessageId: row.rootMessageId,
            author: { id: row.authorId, name: row.authorName },
          },
        }
      : {
          ...base,
          type: 'reply',
          data: {
            conversationId: row.conversationId,
            messageId: row.messageId,
            rootMessageId: row.rootMessageId,
            author: { id: row.authorId, name: row.authorName },
          },
        };
  }
  if (row.rootMessageId === null) {
    throw new Error('Invalid thread_reply notification row');
  }
  return {
    ...base,
    type: 'thread_reply',
    data: {
      conversationId: row.conversationId,
      messageId: row.messageId,
      rootMessageId: row.rootMessageId,
      author:
        row.authorId !== null && row.authorName !== null
          ? { id: row.authorId, name: row.authorName }
          : null,
    },
  };
}
