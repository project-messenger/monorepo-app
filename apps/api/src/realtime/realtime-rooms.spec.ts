import { RealtimeRooms } from './realtime-rooms.js';
import type { AppServer } from './socket.types.js';

// A fake socket.io server: which sockets really move is checked in
// test/direct-messages.e2e-spec.ts.
describe('RealtimeRooms', () => {
  function fakeServer() {
    const local = { socketsJoin: vi.fn(), socketsLeave: vi.fn() };
    const all = {
      socketsJoin: vi.fn(),
      socketsLeave: vi.fn(),
      emit: vi.fn(),
      except: vi.fn(() => all),
    };
    const server = {
      in: vi.fn(() => all),
      local: { in: vi.fn(() => local) },
      to: vi.fn(() => all),
    };
    return { server, local, all };
  }

  it('moves the users’ sockets into the rooms, here and on other instances', () => {
    const { server, local, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);

    rooms.join(['u-1', 'u-2'], ['chat:c-1']);

    expect(server.local.in).toHaveBeenCalledWith(['user:u-1', 'user:u-2']);
    expect(local.socketsJoin).toHaveBeenCalledWith(['chat:c-1']);
    // Directly too: through Redis alone they would not move while it is down.
    expect(server.in).toHaveBeenCalledWith(['user:u-1', 'user:u-2']);
    expect(all.socketsJoin).toHaveBeenCalledWith(['chat:c-1']);
  });

  it('takes the user’s sockets out of the rooms, here and on other instances', () => {
    const { server, local, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);

    rooms.leave('u-1', ['chat:c-1', 'chat:c-2']);

    expect(server.local.in).toHaveBeenCalledWith('user:u-1');
    expect(local.socketsLeave).toHaveBeenCalledWith(['chat:c-1', 'chat:c-2']);
    expect(server.in).toHaveBeenCalledWith('user:u-1');
    expect(all.socketsLeave).toHaveBeenCalledWith(['chat:c-1', 'chat:c-2']);
  });

  it('does nothing without rooms', () => {
    const { server } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);

    rooms.join(['u-1'], []);
    rooms.leave('u-1', []);

    expect(server.in).not.toHaveBeenCalled();
    expect(server.local.in).not.toHaveBeenCalled();
  });

  it('broadcasts a new message to the conversation room', () => {
    const { server, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const message = { id: 'm-1', conversationId: 'c-1' };

    rooms.emitNewMessage('c-1', message as never);

    expect(server.to).toHaveBeenCalledWith(['chat:c-1']);
    expect(all.emit).toHaveBeenCalledWith('message:new', message);
  });

  it('broadcasts message:pinned and message:unpinned to the conversation room', () => {
    const { server, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const pinned = {
      conversationId: 'c-1',
      messageId: 'm-1',
      pinnedBy: 'u-1',
      pinnedAt: '2026-12-01T12:10:00.000Z',
    };

    rooms.emitMessagePinned(pinned);
    rooms.emitMessageUnpinned({ conversationId: 'c-1', messageId: 'm-1' });

    expect(server.to).toHaveBeenNthCalledWith(1, 'chat:c-1');
    expect(server.to).toHaveBeenNthCalledWith(2, 'chat:c-1');
    expect(all.emit).toHaveBeenNthCalledWith(1, 'message:pinned', pinned);
    expect(all.emit).toHaveBeenNthCalledWith(2, 'message:unpinned', {
      conversationId: 'c-1',
      messageId: 'm-1',
    });
  });

  it('broadcasts a PR update signal without details to the project room', () => {
    const { server, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);

    rooms.emitGithubPullRequestsUpdated('pr-1', ['t-1', 't-1', 't-2']);

    expect(server.to).toHaveBeenCalledWith('project:pr-1');
    expect(all.emit).toHaveBeenCalledWith('github:pull_requests_updated', {
      taskIds: ['t-1', 't-2'],
    });
  });

  it('broadcasts a user message:new without the sending socket and with the self-chat owner room', () => {
    const { server, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const message = { id: 'm-1', conversationId: 'c-1' };

    rooms.emitNewMessage('c-1', message as never, {
      selfUserId: 'u-1',
      excludeSocketId: 's-1',
    });

    expect(server.to).toHaveBeenCalledWith(['chat:c-1', 'user:u-1']);
    expect(all.except).toHaveBeenCalledWith('s-1');
    expect(all.emit).toHaveBeenCalledWith('message:new', message);
  });

  function fakeSocket(id: string, userId: string) {
    return { id, data: { userId }, emit: vi.fn() };
  }

  it('broadcasts a retried message:new with reaction userIds identically, excluding the sending socket', () => {
    const { server, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const message = {
      id: 'm-1',
      conversationId: 'c-1',
      reactions: [{ emoji: '👍', userIds: ['u-1', 'u-2'] }],
    };

    rooms.emitNewMessage('c-1', message as never, {
      selfUserId: 'u-1',
      excludeSocketId: 's-1',
    });

    expect(server.to).toHaveBeenCalledWith(['chat:c-1', 'user:u-1']);
    expect(all.except).toHaveBeenCalledWith('s-1');
    expect(all.emit).toHaveBeenCalledWith('message:new', message);
  });

  it('broadcasts message:updated to the room and the self-chat owner room', () => {
    const { server, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const message = {
      id: 'm-1',
      conversationId: 'c-1',
      reactions: [{ emoji: '👍', userIds: ['u-1'] }],
    };

    rooms.emitUpdatedMessage(message as never, 'u-1');

    expect(server.to).toHaveBeenCalledWith(['chat:c-1', 'user:u-1']);
    expect(all.except).not.toHaveBeenCalled();
    expect(all.emit).toHaveBeenCalledWith('message:updated', message);
  });

  it('delivers personalized thread fields to local sockets when the inter-server lookup fails', async () => {
    const localSocket = fakeSocket('s-local', 'u-1');
    const local = {
      except: vi.fn(),
      fetchSockets: vi.fn(() => Promise.resolve([localSocket])),
    };
    local.except.mockImplementation(() => local);
    const all = {
      except: vi.fn(),
      fetchSockets: vi.fn(() => Promise.reject(new Error('redis down'))),
    };
    all.except.mockImplementation(() => all);
    const server = {
      in: vi.fn(() => all),
      local: { in: vi.fn(() => local) },
      to: vi.fn(),
    };
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const message = {
      id: 'm-1',
      conversationId: 'c-1',
      reactions: [{ emoji: '👍', userIds: ['u-1'] }],
      threadSubscribed: false,
      threadUnreadCount: 0,
    };
    const threadStatesByUser = new Map([
      ['u-1', { subscribed: true, lastReadSeq: '4', unreadCount: 2 }],
    ]);

    rooms.emitUpdatedMessage(message as never, undefined, threadStatesByUser);
    rooms.emitNewMessage('c-1', message as never, {
      excludeSocketId: 's-sender',
      threadStatesByUser,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(all.fetchSockets).toHaveBeenCalledTimes(2);
    expect(localSocket.emit).toHaveBeenCalledWith('message:updated', {
      ...message,
      threadSubscribed: true,
      threadUnreadCount: 2,
    });
    expect(localSocket.emit).toHaveBeenCalledWith('message:new', {
      ...message,
      threadSubscribed: true,
      threadUnreadCount: 2,
    });
  });

  it('sends thread:state_updated only to the subscriber user room', () => {
    const { server, all } = fakeServer();
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const payload = {
      conversationId: 'c-1',
      rootMessageId: 'm-1',
      subscribed: true,
      lastReadSeq: '4',
      unreadCount: 2,
    };

    rooms.emitThreadStateUpdated('u-1', payload);

    expect(server.to).toHaveBeenCalledWith('user:u-1');
    expect(all.emit).toHaveBeenCalledWith('thread:state_updated', payload);
  });

  it('personalizes thread fields per socket when a root has subscribers', async () => {
    const sockets = [
      fakeSocket('s-1', 'u-1'),
      fakeSocket('s-2', 'u-2'),
      fakeSocket('s-3', 'u-3'),
    ];
    const local = {
      except: vi.fn(),
      fetchSockets: vi.fn(() => Promise.resolve(sockets)),
    };
    local.except.mockImplementation(() => local);
    const all = {
      socketsJoin: vi.fn(),
      socketsLeave: vi.fn(),
      emit: vi.fn(),
      except: vi.fn(),
      fetchSockets: vi.fn(() => Promise.resolve(sockets)),
    };
    all.except.mockImplementation(() => all);
    const server = {
      in: vi.fn(() => all),
      local: { in: vi.fn(() => local) },
      to: vi.fn(),
    };
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const message = {
      id: 'm-1',
      conversationId: 'c-1',
      reactions: [],
      threadSubscribed: false,
      threadUnreadCount: 0,
    };
    const threadStatesByUser = new Map([
      ['u-1', { subscribed: true, lastReadSeq: '4', unreadCount: 2 }],
      ['u-3', { subscribed: true, lastReadSeq: '4', unreadCount: 0 }],
    ]);

    rooms.emitUpdatedMessage(message as never, undefined, threadStatesByUser);

    await vi.waitFor(() => expect(all.fetchSockets).toHaveBeenCalled());
    expect(server.local.in).toHaveBeenCalledWith(['chat:c-1']);
    expect(server.in).toHaveBeenCalledWith(['chat:c-1']);
    expect(all.emit).not.toHaveBeenCalled();
    expect(sockets[0].emit).toHaveBeenCalledExactlyOnceWith('message:updated', {
      ...message,
      threadSubscribed: true,
      threadUnreadCount: 2,
    });
    expect(sockets[1].emit).toHaveBeenCalledExactlyOnceWith('message:updated', {
      ...message,
      threadSubscribed: false,
      threadUnreadCount: 0,
    });
    expect(sockets[2].emit).toHaveBeenCalledExactlyOnceWith('message:updated', {
      ...message,
      threadSubscribed: true,
      threadUnreadCount: 0,
    });
  });

  it('personalizes thread fields on message:new without the sending socket', async () => {
    const localSocket = fakeSocket('s-2', 'u-2');
    const remoteSocket = fakeSocket('s-3', 'u-1');
    const local = {
      except: vi.fn(),
      fetchSockets: vi.fn(() => Promise.resolve([localSocket])),
    };
    local.except.mockImplementation(() => local);
    const all = {
      socketsJoin: vi.fn(),
      socketsLeave: vi.fn(),
      emit: vi.fn(),
      except: vi.fn(),
      fetchSockets: vi.fn(() => Promise.resolve([localSocket, remoteSocket])),
    };
    all.except.mockImplementation(() => all);
    const server = {
      in: vi.fn(() => all),
      local: { in: vi.fn(() => local) },
      to: vi.fn(),
    };
    const rooms = new RealtimeRooms();
    rooms.attach(server as unknown as AppServer);
    const message = {
      id: 'm-1',
      conversationId: 'c-1',
      reactions: [],
      threadSubscribed: false,
      threadUnreadCount: 0,
    };
    const threadStatesByUser = new Map([
      ['u-1', { subscribed: true, lastReadSeq: '4', unreadCount: 1 }],
    ]);

    rooms.emitNewMessage('c-1', message as never, {
      excludeSocketId: 's-sender',
      threadStatesByUser,
    });

    await vi.waitFor(() => expect(all.fetchSockets).toHaveBeenCalled());
    expect(local.except).toHaveBeenCalledWith('s-sender');
    expect(all.except).toHaveBeenCalledWith('s-sender');
    expect(all.emit).not.toHaveBeenCalled();
    expect(localSocket.emit).toHaveBeenCalledExactlyOnceWith('message:new', {
      ...message,
      threadSubscribed: false,
      threadUnreadCount: 0,
    });
    expect(remoteSocket.emit).toHaveBeenCalledExactlyOnceWith('message:new', {
      ...message,
      threadSubscribed: true,
      threadUnreadCount: 1,
    });
  });

  it('does nothing before the server starts', () => {
    const rooms = new RealtimeRooms();

    expect(() => {
      rooms.join(['u-1'], ['chat:c-1']);
      rooms.leave('u-1', ['chat:c-1']);
      rooms.emitNewMessage('c-1', { id: 'm-1' } as never);
      rooms.emitMessagePinned({
        conversationId: 'c-1',
        messageId: 'm-1',
        pinnedBy: 'u-1',
        pinnedAt: '2026-12-01T12:10:00.000Z',
      });
      rooms.emitMessageUnpinned({ conversationId: 'c-1', messageId: 'm-1' });
    }).not.toThrow();
  });
});
