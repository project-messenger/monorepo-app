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

    expect(server.to).toHaveBeenCalledWith('chat:c-1');
    expect(all.emit).toHaveBeenCalledWith('message:new', message);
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

  it('does nothing before the server starts', () => {
    const rooms = new RealtimeRooms();

    expect(() => {
      rooms.join(['u-1'], ['chat:c-1']);
      rooms.leave('u-1', ['chat:c-1']);
      rooms.emitNewMessage('c-1', { id: 'm-1' } as never);
    }).not.toThrow();
  });
});
