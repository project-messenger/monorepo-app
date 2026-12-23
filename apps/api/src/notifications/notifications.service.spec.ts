import { NotFoundException } from '@nestjs/common';
import { fakeDatabase } from '../../test/fake-database.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { NotificationsService } from './notifications.service.js';

describe('NotificationsService', () => {
  const userId = 'recipient';
  const notificationId = 'notification';
  const invitationId = 'invitation';
  const workspace = { id: 'workspace', name: 'Studio' };
  const createdAt = new Date('2026-12-20T10:00:00Z');
  const readAt = new Date('2026-12-20T11:00:00Z');

  function setup(answers: unknown[][]) {
    const { db } = fakeDatabase(answers);
    const realtime = new RealtimeRooms();
    const emit = vi.spyOn(realtime, 'emitNotificationChanged');
    return { service: new NotificationsService(db, realtime), emit };
  }

  it('maps invitation data and read timestamps to the response', async () => {
    const row = {
      id: notificationId,
      type: 'workspace_invitation',
      invitationId,
      workspace,
      createdAt,
    };
    const { service } = setup([
      [
        { ...row, readAt },
        { ...row, id: 'unread', readAt: null },
      ],
    ]);
    const notification = {
      id: notificationId,
      type: 'workspace_invitation',
      data: { invitationId, workspace },
      createdAt: createdAt.toISOString(),
      readAt: readAt.toISOString(),
    };

    await expect(service.findMine(userId)).resolves.toEqual([
      notification,
      { ...notification, id: 'unread', readAt: null },
    ]);
  });

  it('broadcasts the change on the first read', async () => {
    const { service, emit } = setup([[{ invitationId, readAt }]]);

    await expect(service.markRead(userId, notificationId)).resolves.toEqual({
      id: notificationId,
      readAt: readAt.toISOString(),
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith(userId, {
      kind: 'read',
      invitationId,
    });
  });

  it('returns the original read time without broadcasting again', async () => {
    const { service, emit } = setup([[], [{ readAt }]]);

    await expect(service.markRead(userId, notificationId)).resolves.toEqual({
      id: notificationId,
      readAt: readAt.toISOString(),
    });
    expect(emit).not.toHaveBeenCalled();
  });

  it('answers 404 when no owned notification is found', async () => {
    const { service, emit } = setup([[], []]);

    await expect(service.markRead(userId, notificationId)).rejects.toThrow(
      NotFoundException,
    );
    expect(emit).not.toHaveBeenCalled();
  });
});
