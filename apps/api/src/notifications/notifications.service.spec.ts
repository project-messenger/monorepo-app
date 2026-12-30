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
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      conversationId: null,
      messageId: null,
      authorId: null,
      authorName: null,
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

  it('maps mention navigation data, author and read timestamps to the response', async () => {
    const conversationId = 'conversation';
    const messageId = '42';
    const author = { id: 'author', name: 'Ann' };
    const { service } = setup([
      [
        {
          id: notificationId,
          type: 'mention',
          invitationId: null,
          workspaceId: null,
          workspaceName: null,
          conversationId,
          messageId,
          rootMessageId: null,
          authorId: author.id,
          authorName: author.name,
          createdAt,
          readAt: null,
        },
      ],
    ]);

    await expect(service.findMine(userId)).resolves.toEqual([
      {
        id: notificationId,
        type: 'mention',
        data: { conversationId, messageId, rootMessageId: null, author },
        createdAt: createdAt.toISOString(),
        readAt: null,
      },
    ]);
  });

  it('broadcasts the mention ids on the first read', async () => {
    const conversationId = 'conversation';
    const messageId = '42';
    const { service, emit } = setup([
      [
        {
          id: notificationId,
          type: 'mention',
          invitationId: null,
          conversationId,
          messageId,
          rootMessageId: null,
          readAt,
        },
      ],
    ]);

    await expect(service.markRead(userId, notificationId)).resolves.toEqual({
      id: notificationId,
      readAt: readAt.toISOString(),
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith(userId, {
      kind: 'read',
      type: 'mention',
      notificationId,
      conversationId,
      messageId,
      rootMessageId: null,
    });
  });

  it('broadcasts the change on the first read', async () => {
    const { service, emit } = setup([
      [
        {
          id: notificationId,
          type: 'workspace_invitation',
          invitationId,
          conversationId: null,
          messageId: null,
          readAt,
        },
      ],
    ]);

    await expect(service.markRead(userId, notificationId)).resolves.toEqual({
      id: notificationId,
      readAt: readAt.toISOString(),
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith(userId, {
      kind: 'read',
      type: 'workspace_invitation',
      notificationId,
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

  it('maps reply navigation data, author and a null root in the main feed', async () => {
    const conversationId = 'conversation';
    const messageId = '43';
    const author = { id: 'author', name: 'Bob' };
    const { service } = setup([
      [
        {
          id: notificationId,
          type: 'reply',
          invitationId: null,
          workspaceId: null,
          workspaceName: null,
          conversationId,
          messageId,
          rootMessageId: null,
          authorId: author.id,
          authorName: author.name,
          createdAt,
          readAt: null,
        },
      ],
    ]);

    await expect(service.findMine(userId)).resolves.toEqual([
      {
        id: notificationId,
        type: 'reply',
        data: { conversationId, messageId, rootMessageId: null, author },
        createdAt: createdAt.toISOString(),
        readAt: null,
      },
    ]);
  });

  it('broadcasts reply ids and the nullable root on the first read', async () => {
    const conversationId = 'conversation';
    const messageId = '43';
    const { service, emit } = setup([
      [
        {
          id: notificationId,
          type: 'reply',
          invitationId: null,
          conversationId,
          messageId,
          rootMessageId: null,
          readAt,
        },
      ],
    ]);

    await expect(service.markRead(userId, notificationId)).resolves.toEqual({
      id: notificationId,
      readAt: readAt.toISOString(),
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith(userId, {
      kind: 'read',
      type: 'reply',
      notificationId,
      conversationId,
      messageId,
      rootMessageId: null,
    });
  });

  it('maps thread_reply navigation data with its root and author', async () => {
    const conversationId = 'conversation';
    const messageId = '43';
    const rootMessageId = '41';
    const author = { id: 'author', name: 'Bob' };
    const { service } = setup([
      [
        {
          id: notificationId,
          type: 'thread_reply',
          invitationId: null,
          workspaceId: null,
          workspaceName: null,
          conversationId,
          messageId,
          rootMessageId,
          authorId: author.id,
          authorName: author.name,
          createdAt,
          readAt: null,
        },
      ],
    ]);

    await expect(service.findMine(userId)).resolves.toEqual([
      {
        id: notificationId,
        type: 'thread_reply',
        data: { conversationId, messageId, rootMessageId, author },
        createdAt: createdAt.toISOString(),
        readAt: null,
      },
    ]);
  });

  it('maps a thread_reply from an integration reply with a null author', async () => {
    const conversationId = 'conversation';
    const messageId = '43';
    const rootMessageId = '41';
    const { service } = setup([
      [
        {
          id: notificationId,
          type: 'thread_reply',
          invitationId: null,
          workspaceId: null,
          workspaceName: null,
          conversationId,
          messageId,
          rootMessageId,
          authorId: null,
          authorName: null,
          createdAt,
          readAt: null,
        },
      ],
    ]);

    await expect(service.findMine(userId)).resolves.toEqual([
      {
        id: notificationId,
        type: 'thread_reply',
        data: { conversationId, messageId, rootMessageId, author: null },
        createdAt: createdAt.toISOString(),
        readAt: null,
      },
    ]);
  });

  it('broadcasts thread_reply ids and root on the first read', async () => {
    const conversationId = 'conversation';
    const messageId = '43';
    const rootMessageId = '41';
    const { service, emit } = setup([
      [
        {
          id: notificationId,
          type: 'thread_reply',
          invitationId: null,
          conversationId,
          messageId,
          rootMessageId,
          readAt,
        },
      ],
    ]);

    await expect(service.markRead(userId, notificationId)).resolves.toEqual({
      id: notificationId,
      readAt: readAt.toISOString(),
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith(userId, {
      kind: 'read',
      type: 'thread_reply',
      notificationId,
      conversationId,
      messageId,
      rootMessageId,
    });
  });

  it('includes the root id when a mention notification in a reply is read', async () => {
    const conversationId = 'conversation';
    const messageId = '43';
    const rootMessageId = '41';
    const { service, emit } = setup([
      [
        {
          id: notificationId,
          type: 'mention',
          invitationId: null,
          conversationId,
          messageId,
          rootMessageId,
          readAt,
        },
      ],
    ]);

    await service.markRead(userId, notificationId);

    expect(emit).toHaveBeenCalledExactlyOnceWith(userId, {
      kind: 'read',
      type: 'mention',
      notificationId,
      conversationId,
      messageId,
      rootMessageId,
    });
  });

  it('answers 404 when no owned notification is found', async () => {
    const { service, emit } = setup([[], []]);

    await expect(service.markRead(userId, notificationId)).rejects.toThrow(
      NotFoundException,
    );
    expect(emit).not.toHaveBeenCalled();
  });
});
