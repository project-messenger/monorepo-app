import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import {
  workspaceInvitations,
  workspaces,
} from '../workspaces/workspaces.table.js';
import type { Notification, NotificationRead } from './notifications.schema.js';
import { notifications } from './notifications.table.js';

@Injectable()
export class NotificationsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async findMine(userId: string): Promise<Notification[]> {
    const rows = await this.db
      .select({
        id: notifications.id,
        type: notifications.type,
        invitationId: notifications.invitationId,
        workspace: { id: workspaces.id, name: workspaces.name },
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .innerJoin(
        workspaceInvitations,
        eq(workspaceInvitations.id, notifications.invitationId),
      )
      .innerJoin(
        workspaces,
        eq(workspaces.id, workspaceInvitations.workspaceId),
      )
      .where(eq(notifications.recipientId, userId))
      .orderBy(desc(notifications.createdAt), desc(notifications.id));

    return rows.map(
      ({ invitationId, workspace, createdAt, readAt, ...row }) => ({
        ...row,
        data: { invitationId, workspace },
        createdAt: createdAt.toISOString(),
        readAt: readAt?.toISOString() ?? null,
      }),
    );
  }

  async markRead(userId: string, id: string): Promise<NotificationRead> {
    const [row] = await this.db
      .update(notifications)
      .set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
      .where(
        and(eq(notifications.id, id), eq(notifications.recipientId, userId)),
      )
      .returning({
        id: notifications.id,
        readAt: sql<Date>`${notifications.readAt}`.mapWith(
          notifications.readAt,
        ),
      });
    if (!row) throw new NotFoundException('Notification not found');
    return { id: row.id, readAt: row.readAt.toISOString() };
  }
}
