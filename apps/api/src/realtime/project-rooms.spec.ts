import { Logger } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { fakeDatabase } from '../../test/fake-database.js';
import type { Database } from '../database/database.js';
import {
  PROJECT_ROOM_RECONCILE_RETRY_MS,
  ProjectRoomsService,
} from './project-rooms.js';
import type { RealtimeRooms } from './realtime-rooms.js';

describe('ProjectRoomsService', () => {
  const me = 'user-me';
  const projectId = 'pr-1';
  const room = `project:${projectId}`;

  function roomsMock() {
    return { join: vi.fn(), leave: vi.fn() };
  }

  it('leaves the sockets out and logs a failed exit re-check without parameters', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const fake = fakeDatabase([]);
    Object.assign(fake.db, {
      select: () => {
        throw new DrizzleQueryError('select …', [me], new Error('timeout'));
      },
    });
    const rooms = roomsMock();
    const service = new ProjectRoomsService(
      fake.db,
      rooms as unknown as RealtimeRooms,
    );

    try {
      await expect(
        service.leaveProjectRooms(me, [projectId]),
      ).resolves.toBeUndefined();
      expect(rooms.leave).toHaveBeenCalledWith(me, [room]);
      expect(rooms.join).not.toHaveBeenCalled();
      expect(String(error.mock.calls[0][0])).toContain('Query failed: timeout');
      expect(String(error.mock.calls[0][0])).not.toContain(me);
    } finally {
      service.onModuleDestroy();
      error.mockRestore();
    }
  });

  it('leaves the sockets out and retries a failed join re-check', async () => {
    vi.useFakeTimers();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const fake = fakeDatabase([
      [{ projectId }],
      [{ userId: me }],
      [{ userId: me }],
    ]);
    const select = fake.db.select.bind(fake.db);
    let failNext = true;
    Object.assign(fake.db, {
      select: (...args: Parameters<Database['select']>) => {
        if (failNext) {
          failNext = false;
          throw new DrizzleQueryError('select …', [], new Error('timeout'));
        }
        return select(...args);
      },
    });
    const rooms = roomsMock();
    const service = new ProjectRoomsService(
      fake.db,
      rooms as unknown as RealtimeRooms,
    );

    try {
      // The check before joining fails: nothing is joined, and the retry
      // picks the member up once the database answers again.
      await service.joinProjectRooms(projectId, [me]);
      expect(rooms.join).not.toHaveBeenCalled();
      expect(rooms.leave).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(PROJECT_ROOM_RECONCILE_RETRY_MS);

      expect(rooms.join).toHaveBeenCalledWith([me], [room]);
      expect(error).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      service.onModuleDestroy();
      error.mockRestore();
      vi.useRealTimers();
    }
  });

  it('retries a failed leave re-check and restores the room of an accessible project', async () => {
    vi.useFakeTimers();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const fake = fakeDatabase([
      [{ projectId }],
      [{ userId: me }],
      [{ userId: me }],
    ]);
    const select = fake.db.select.bind(fake.db);
    let failNext = true;
    Object.assign(fake.db, {
      select: (...args: Parameters<Database['select']>) => {
        if (failNext) {
          failNext = false;
          throw new DrizzleQueryError('select …', [], new Error('timeout'));
        }
        return select(...args);
      },
    });
    const rooms = roomsMock();
    const service = new ProjectRoomsService(
      fake.db,
      rooms as unknown as RealtimeRooms,
    );

    try {
      // A stale leave takes the sockets out, then the re-check fails.
      await service.leaveProjectRooms(me, [projectId]);
      expect(rooms.leave).toHaveBeenCalledWith(me, [room]);
      expect(rooms.join).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(PROJECT_ROOM_RECONCILE_RETRY_MS);

      // The membership is still there: the next check puts it back.
      expect(rooms.join).toHaveBeenCalledWith([me], [room]);
      expect(error).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      service.onModuleDestroy();
      error.mockRestore();
      vi.useRealTimers();
    }
  });
});
