import { HttpException, Logger } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { Transaction } from '../database/database.js';
import type { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { ConversationsService } from './conversations.service.js';

// The database is fake (test/fake-database.ts): what the queries find, the
// unique index of the pair and the rooms of real sockets are checked in
// test/direct-messages.e2e-spec.ts. Here — what the service does with the rows.
describe('ConversationsService', () => {
  // `a…` < `b…`: the order of the pair in the table.
  const me = 'b0000000-0000-4000-8000-000000000000';
  const other = 'a0000000-0000-4000-8000-000000000000';
  const workspaceId = 'ws-1';
  const createdAt = new Date('2026-12-01T10:00:00Z');
  const conversation = {
    id: 'c-1',
    workspaceId,
    kind: 'dm',
    dmUserA: other,
    dmUserB: me,
    lastSeq: '0',
    lastMessageAt: null,
    createdAt,
  };
  const selfConversation = {
    id: 's-1',
    workspaceId,
    lastSeq: '0',
    lastMessageAt: null,
    createdAt,
  };

  const rooms = {
    join: vi.fn(),
    leave: vi.fn(),
    emitConversationReadUpdated: vi.fn(),
  };
  let queries: FakeQuery[];
  let transactions: Record<string, string>[];
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    transactions = fake.transactions;
    return new ConversationsService(fake.db, rooms as unknown as RealtimeRooms);
  }
  const writes = () => queries.filter((query) => query.kind !== 'select');

  async function statusOf(promise: Promise<unknown>) {
    const error: unknown = await promise.then(
      () => undefined,
      (err: unknown) => err,
    );
    if (!(error instanceof HttpException)) throw new Error('No HttpException');
    return error.getStatus();
  }

  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('openDirectMessage', () => {
    const people = [
      { id: me, name: 'Me' },
      { id: other, name: 'Ann' },
    ];
    // The membership read once more after the join: both are still in.
    const stillIn = [{ userId: me }, { userId: other }];

    it('answers 400 with the field when the other person is the caller', async () => {
      const conversations = service([]);

      const error: unknown = await conversations
        .openDirectMessage(me, workspaceId, me)
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getResponse()).toMatchObject({
        statusCode: 400,
        errorCode: 'validation_failed',
        errors: [{ path: 'userId' }],
      });
      expect(queries).toEqual([]);
    });

    it('answers 404 when the caller is not a member of the workspace', async () => {
      const conversations = service([[people[1]]]);

      expect(
        await statusOf(conversations.openDirectMessage(me, workspaceId, other)),
      ).toBe(404);
      expect(writes()).toEqual([]);
    });

    it('answers 404 when the other person is not a member', async () => {
      const conversations = service([[people[0]]]);

      expect(
        await statusOf(conversations.openDirectMessage(me, workspaceId, other)),
      ).toBe(404);
      expect(writes()).toEqual([]);
    });

    it('creates the conversation with the pair in order and both members', async () => {
      const conversations = service([
        people,
        [conversation],
        [],
        stillIn,
        stillIn,
        [conversation],
        [
          {
            conversationId: 'c-1',
            lastReadSeq: '0',
            unreadCount: 0,
            mentionCount: 0,
            firstUnreadSeq: null,
          },
        ],
      ]);

      const result = await conversations.openDirectMessage(
        me,
        workspaceId,
        other,
      );

      expect(writes().map((query) => query.args.values)).toEqual([
        { workspaceId, kind: 'dm', dmUserA: other, dmUserB: me },
        [
          { conversationId: 'c-1', userId: other },
          { conversationId: 'c-1', userId: me },
        ],
      ]);
      expect(result).toEqual({
        id: 'c-1',
        workspaceId,
        otherUser: { id: other, name: 'Ann', isMember: true },
        lastChangeSeq: '0',
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
        lastMessageAt: null,
        createdAt: '2026-12-01T10:00:00.000Z',
      });
    });

    it('returns the existing conversation without adding members', async () => {
      const existing = {
        ...conversation,
        lastSeq: '7',
        lastMessageAt: new Date('2026-12-01T11:00:00Z'),
      };
      const conversations = service([
        people,
        [],
        [existing],
        stillIn,
        stillIn,
        [existing],
        [],
      ]);

      const result = await conversations.openDirectMessage(
        me,
        workspaceId,
        other,
      );

      expect(writes().map((query) => query.kind)).toEqual(['insert']);
      expect(result).toMatchObject({
        id: 'c-1',
        lastChangeSeq: '7',
        lastMessageAt: '2026-12-01T11:00:00.000Z',
      });
    });

    it('answers 404 and moves no sockets when the existing row is gone', async () => {
      // The INSERT hit the row, then a cascade deleted it before the SELECT.
      const conversations = service([people, [], []]);

      expect(
        await statusOf(conversations.openDirectMessage(me, workspaceId, other)),
      ).toBe(404);
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('puts the sockets of both people into its room after the commit', async () => {
      const conversations = service([
        people,
        [],
        [conversation],
        stillIn,
        stillIn,
        [conversation],
        [],
      ]);

      await conversations.openDirectMessage(me, workspaceId, other);

      expect(rooms.join).toHaveBeenCalledWith([me, other], ['chat:c-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('takes out again the one removed between the check and the join', async () => {
      const conversations = service([
        people,
        [],
        [conversation],
        stillIn,
        [{ userId: me }],
        [{ userId: me }],
        [conversation],
        [],
      ]);

      await conversations.openDirectMessage(me, workspaceId, other);

      expect(rooms.join).toHaveBeenNthCalledWith(1, [me, other], ['chat:c-1']);
      expect(rooms.join).toHaveBeenNthCalledWith(2, [me], ['chat:c-1']);
      expect(rooms.join).toHaveBeenCalledTimes(2);
      expect(rooms.leave).toHaveBeenCalledOnce();
      expect(rooms.leave).toHaveBeenCalledWith(other, ['chat:c-1']);
    });

    it('does not join a user already removed before the check', async () => {
      const conversations = service([
        people,
        [],
        [conversation],
        [{ userId: me }],
        [{ userId: me }],
        [conversation],
        [],
      ]);

      await conversations.openDirectMessage(me, workspaceId, other);

      expect(rooms.join).toHaveBeenCalledOnce();
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:c-1']);
      expect(rooms.leave).toHaveBeenCalledOnce();
      expect(rooms.leave).toHaveBeenCalledWith(other, ['chat:c-1']);
    });

    it('answers 404 when the caller was removed during the room checks', async () => {
      const conversations = service([
        people,
        [],
        [conversation],
        stillIn,
        stillIn,
        [],
      ]);

      expect(
        await statusOf(conversations.openDirectMessage(me, workspaceId, other)),
      ).toBe(404);
    });

    it('moves no sockets when the transaction fails', async () => {
      // No answer for the INSERT: the fake database rejects it.
      const conversations = service([people]);

      await expect(
        conversations.openDirectMessage(me, workspaceId, other),
      ).rejects.toThrow();
      expect(rooms.join).not.toHaveBeenCalled();
    });
  });

  describe('openSelfChat', () => {
    it('answers 404 when the caller is not a member of the workspace', async () => {
      const conversations = service([[]]);

      expect(await statusOf(conversations.openSelfChat(me, workspaceId))).toBe(
        404,
      );
      expect(writes()).toEqual([]);
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('creates the self chat with the owner as its only member', async () => {
      const conversations = service([
        [{ userId: me }],
        [selfConversation],
        [],
        [{ userId: me }],
        [{ userId: me }],
        [selfConversation],
        [
          {
            conversationId: 's-1',
            lastReadSeq: '0',
            unreadCount: 0,
            mentionCount: 0,
            firstUnreadSeq: null,
          },
        ],
      ]);

      const result = await conversations.openSelfChat(me, workspaceId);

      expect(writes().map((query) => query.args.values)).toEqual([
        { workspaceId, kind: 'self', ownerId: me },
        { conversationId: 's-1', userId: me },
      ]);
      expect(result).toEqual({
        id: 's-1',
        workspaceId,
        lastChangeSeq: '0',
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
        lastMessageAt: null,
        createdAt: '2026-12-01T10:00:00.000Z',
      });
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:s-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('returns the existing self chat without adding a member again', async () => {
      const existing = {
        ...selfConversation,
        lastSeq: '7',
        lastMessageAt: new Date('2026-12-01T11:00:00Z'),
      };
      const conversations = service([
        [{ userId: me }],
        [],
        [existing],
        [{ userId: me }],
        [{ userId: me }],
        [existing],
        [],
      ]);

      const result = await conversations.openSelfChat(me, workspaceId);

      expect(writes().map((query) => query.kind)).toEqual(['insert']);
      expect(result).toMatchObject({
        id: 's-1',
        lastChangeSeq: '7',
        lastMessageAt: '2026-12-01T11:00:00.000Z',
      });
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:s-1']);
    });

    it('answers 404 and moves no sockets when the existing row is gone', async () => {
      const conversations = service([[{ userId: me }], [], []]);

      expect(await statusOf(conversations.openSelfChat(me, workspaceId))).toBe(
        404,
      );
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('answers 404 when the workspace is deleted before the insert', async () => {
      const cause = new DatabaseError('foreign key violation', 0, 'error');
      cause.code = '23503';
      cause.constraint = 'conversations_workspace_id_fk';
      const err = new DrizzleQueryError('insert …', [], cause);
      const fake = fakeDatabase([[{ userId: me }]]);
      Object.assign(fake.db, { transaction: () => Promise.reject(err) });
      const conversations = new ConversationsService(
        fake.db,
        rooms as unknown as RealtimeRooms,
      );

      expect(await statusOf(conversations.openSelfChat(me, workspaceId))).toBe(
        404,
      );
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('keeps the owner out and answers 404 when they were removed meanwhile', async () => {
      const conversations = service([
        [{ userId: me }],
        [selfConversation],
        [],
        [],
        [],
        [],
      ]);

      expect(await statusOf(conversations.openSelfChat(me, workspaceId))).toBe(
        404,
      );
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:s-1']);
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('puts the owner back when invited again while the rooms were checked', async () => {
      const conversations = service([
        [{ userId: me }],
        [selfConversation],
        [],
        [],
        [{ userId: me }],
        [{ userId: me }],
        [selfConversation],
        [],
      ]);

      await conversations.openSelfChat(me, workspaceId);

      expect(rooms.leave).toHaveBeenCalledOnce();
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:s-1']);
      expect(rooms.join).toHaveBeenCalledOnce();
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:s-1']);
    });
  });

  describe('findDirectMessages', () => {
    it('answers 404 to a non-member', async () => {
      const conversations = service([[]]);

      expect(
        await statusOf(conversations.findDirectMessages(me, workspaceId)),
      ).toBe(404);
    });

    it('marks the other person who has left the workspace', async () => {
      const row = {
        id: 'c-1',
        workspaceId,
        lastSeq: '3',
        lastMessageAt: new Date('2026-12-01T11:00:00Z'),
        createdAt,
        otherId: other,
        otherName: 'Ann',
      };
      const conversations = service([
        [{ userId: me }],
        [
          { ...row, otherMembership: other },
          { ...row, id: 'c-2', otherMembership: null, lastMessageAt: null },
        ],
        [
          {
            conversationId: 'c-1',
            lastReadSeq: '2',
            unreadCount: 1,
            mentionCount: 0,
            firstUnreadSeq: '3',
          },
        ],
      ]);

      const list = await conversations.findDirectMessages(me, workspaceId);

      expect(list.map((dm) => [dm.id, dm.otherUser.isMember])).toEqual([
        ['c-1', true],
        ['c-2', false],
      ]);
      expect(list[0]).toEqual({
        id: 'c-1',
        workspaceId,
        otherUser: { id: other, name: 'Ann', isMember: true },
        lastChangeSeq: '3',
        lastReadSeq: '2',
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: '3',
        lastMessageAt: '2026-12-01T11:00:00.000Z',
        createdAt: '2026-12-01T10:00:00.000Z',
      });
      expect(transactions).toEqual([
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      ]);
    });
  });

  describe('markRead', () => {
    const accessibleDm = {
      id: 'c-1',
      workspaceId,
      kind: 'dm',
      projectId: null,
      name: null,
      isPrivate: null,
      dmUserA: other,
      dmUserB: me,
      lastSeq: '9',
      memberLastReadSeq: '2',
    };

    it('returns 404 without access and emits nothing', async () => {
      const conversations = service([[]]);

      expect(await statusOf(conversations.markRead(me, 'c-1', '5'))).toBe(404);
      expect(rooms.emitConversationReadUpdated).not.toHaveBeenCalled();
    });

    it('updates the mark, returns the read state and emits to the user room', async () => {
      const stateRow = {
        conversationId: 'c-1',
        lastReadSeq: '7',
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: '8',
      };
      const conversations = service([
        [accessibleDm],
        [{ userId: me }],
        [{ lastReadSeq: '2' }],
        [{ lastReadSeq: '7' }],
        [stateRow],
        [stateRow],
      ]);

      const state = await conversations.markRead(me, 'c-1', '99');

      expect(state).toEqual(stateRow);
      expect(queries[1].args.for).toBe('share');
      expect(queries[2].args.for).toBe('update');
      expect(queries[3].args.set).toMatchObject({
        lastReadSeq: expect.anything(),
      });
      expect(rooms.emitConversationReadUpdated).toHaveBeenCalledWith(
        me,
        stateRow,
      );
    });

    it('does not emit when the mark did not grow', async () => {
      const stateRow = {
        conversationId: 'c-1',
        lastReadSeq: '2',
        unreadCount: 3,
        mentionCount: 0,
        firstUnreadSeq: '3',
      };
      const conversations = service([
        [accessibleDm],
        [{ userId: me }],
        [{ lastReadSeq: '2' }],
        [{ lastReadSeq: '2' }],
        [stateRow],
        [stateRow],
      ]);

      const state = await conversations.markRead(me, 'c-1', '1');

      expect(state).toEqual(stateRow);
      expect(rooms.emitConversationReadUpdated).not.toHaveBeenCalled();
    });

    it('persists the implicit current lastSeq for a legacy open-channel member without an event', async () => {
      const openChannel = {
        ...accessibleDm,
        kind: 'channel',
        projectId: 'pr-1',
        name: 'General',
        isPrivate: false,
        dmUserA: null,
        dmUserB: null,
        memberLastReadSeq: null,
      };
      const stateRow = {
        conversationId: 'c-1',
        lastReadSeq: '9',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      };
      const conversations = service([
        [openChannel],
        [{ userId: me }],
        [],
        [{ userId: me }],
        [{ lastReadSeq: '9' }],
        [stateRow],
        [stateRow],
      ]);

      const state = await conversations.markRead(me, 'c-1', '3');

      expect(state).toEqual(stateRow);
      expect(writes().map((query) => query.kind)).toEqual(['insert']);
      expect(rooms.emitConversationReadUpdated).not.toHaveBeenCalled();
    });

    it('persists the implicit current lastSeq for a task discussion member without a row', async () => {
      const taskConversation = {
        ...accessibleDm,
        kind: 'task',
        projectId: 'pr-1',
        name: null,
        isPrivate: null,
        dmUserA: null,
        dmUserB: null,
        memberLastReadSeq: null,
      };
      const stateRow = {
        conversationId: 'c-1',
        lastReadSeq: '9',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      };
      const conversations = service([
        [taskConversation],
        [{ userId: me }],
        [],
        [{ userId: me }],
        [{ lastReadSeq: '9' }],
        [stateRow],
        [stateRow],
      ]);

      const state = await conversations.markRead(me, 'c-1', '3');

      expect(state).toEqual(stateRow);
      expect(writes().map((query) => query.kind)).toEqual(['insert']);
      expect(rooms.emitConversationReadUpdated).not.toHaveBeenCalled();
    });

    it('applies the mark to a membership row inserted concurrently', async () => {
      const openChannel = {
        ...accessibleDm,
        kind: 'channel',
        projectId: 'pr-1',
        name: 'General',
        isPrivate: false,
        dmUserA: null,
        dmUserB: null,
        memberLastReadSeq: null,
      };
      const stateRow = {
        conversationId: 'c-1',
        lastReadSeq: '7',
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: '8',
      };
      const conversations = service([
        [openChannel],
        [{ userId: me }],
        [],
        [{ userId: me }],
        [],
        [{ lastReadSeq: '2' }],
        [{ lastReadSeq: '7' }],
        [stateRow],
        [stateRow],
      ]);

      const state = await conversations.markRead(me, 'c-1', '7');

      expect(state).toEqual(stateRow);
      expect(writes().map((query) => query.kind)).toEqual(['insert', 'update']);
      expect(rooms.emitConversationReadUpdated).toHaveBeenCalledWith(
        me,
        stateRow,
      );
    });

    it('answers 404 when workspace membership is gone before creating a legacy row', async () => {
      const openChannel = {
        ...accessibleDm,
        kind: 'channel',
        projectId: 'pr-1',
        name: 'General',
        isPrivate: false,
        dmUserA: null,
        dmUserB: null,
        memberLastReadSeq: null,
      };
      const conversations = service([[openChannel], []]);

      expect(await statusOf(conversations.markRead(me, 'c-1', '7'))).toBe(404);
      expect(writes()).toEqual([]);
      expect(rooms.emitConversationReadUpdated).not.toHaveBeenCalled();
    });

    it('answers 404 when project membership is gone before creating a legacy row', async () => {
      const openChannel = {
        ...accessibleDm,
        kind: 'channel',
        projectId: 'pr-1',
        name: 'General',
        isPrivate: false,
        dmUserA: null,
        dmUserB: null,
        memberLastReadSeq: null,
      };
      const conversations = service([[openChannel], [{ userId: me }], [], []]);

      expect(await statusOf(conversations.markRead(me, 'c-1', '7'))).toBe(404);
      expect(writes()).toEqual([]);
      expect(rooms.emitConversationReadUpdated).not.toHaveBeenCalled();
    });

    it('emits the in-transaction state when the fresh post-commit read fails', async () => {
      const stateRow = {
        conversationId: 'c-1',
        lastReadSeq: '7',
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: '8',
      };
      // No answer for the fresh read after commit: it rejects and is caught.
      const conversations = service([
        [accessibleDm],
        [{ userId: me }],
        [{ lastReadSeq: '2' }],
        [{ lastReadSeq: '7' }],
        [stateRow],
      ]);

      const state = await conversations.markRead(me, 'c-1', '99');

      expect(state).toEqual(stateRow);
      expect(rooms.emitConversationReadUpdated).toHaveBeenCalledWith(
        me,
        stateRow,
      );
    });

    it('answers 404 without counters or an event when access is lost before the fresh read', async () => {
      const stateRow = {
        conversationId: 'c-1',
        lastReadSeq: '7',
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: '8',
      };
      const conversations = service([
        [accessibleDm],
        [{ userId: me }],
        [{ lastReadSeq: '2' }],
        [{ lastReadSeq: '7' }],
        [stateRow],
        [],
      ]);

      expect(await statusOf(conversations.markRead(me, 'c-1', '99'))).toBe(404);
      expect(rooms.emitConversationReadUpdated).not.toHaveBeenCalled();
    });

    it('answers 404 without writing when workspace removal commits before the mark lock', async () => {
      const conversations = service([[accessibleDm], []]);

      expect(await statusOf(conversations.markRead(me, 'c-1', '99'))).toBe(404);
      expect(writes()).toEqual([]);
      expect(rooms.emitConversationReadUpdated).not.toHaveBeenCalled();
    });
  });

  describe('accessibleIds', () => {
    it('gives the ids of the rows', async () => {
      const conversations = service([[{ id: 'c-1' }, { id: 'c-2' }]]);

      expect(await conversations.accessibleIds(me)).toEqual(['c-1', 'c-2']);
    });
  });

  describe('joinWorkspaceRooms', () => {
    it('puts the user’s sockets into the rooms of the workspace’s direct conversations and self chats', async () => {
      const conversations = service([
        [{ id: 'c-1' }],
        [{ userId: me }],
        [{ userId: me }],
      ]);

      await conversations.joinWorkspaceRooms(me, workspaceId);

      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:c-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('takes them out again when the user was removed meanwhile', async () => {
      const conversations = service([
        [{ id: 'c-1' }],
        [{ userId: me }],
        [],
        [],
      ]);

      await conversations.joinWorkspaceRooms(me, workspaceId);

      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:c-1']);
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:c-1']);
    });

    it('puts them back when the user returned while the removal was finishing', async () => {
      const conversations = service([
        [{ id: 'c-1' }],
        [],
        [{ userId: me }],
        [{ userId: me }],
      ]);

      await conversations.joinWorkspaceRooms(me, workspaceId);

      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:c-1']);
      expect(rooms.join).toHaveBeenCalledOnce();
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:c-1']);
    });

    it('does nothing without conversations', async () => {
      const conversations = service([[]]);

      await conversations.joinWorkspaceRooms(me, workspaceId);

      expect(rooms.join).not.toHaveBeenCalled();
      expect(queries).toHaveLength(1);
    });

    it('logs a failed query and does not reject', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        select: () => {
          throw new DrizzleQueryError('select …', [me], new Error('timeout'));
        },
      });
      const failing = new ConversationsService(
        fake.db,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await expect(
          failing.joinWorkspaceRooms(me, workspaceId),
        ).resolves.toBeUndefined();
        expect(rooms.join).not.toHaveBeenCalled();
        expect(String(error.mock.calls[0][0])).toContain(
          'Query failed: timeout',
        );
        expect(String(error.mock.calls[0][0])).not.toContain(me);
      } finally {
        error.mockRestore();
      }
    });
  });

  describe('workspaceRoomNames', () => {
    it('gives the rooms of the user’s direct conversations and self chats', async () => {
      const fake = fakeDatabase([[{ id: 'c-1' }, { id: 's-1' }]]);
      const conversations = new ConversationsService(
        fake.db,
        rooms as unknown as RealtimeRooms,
      );

      expect(
        await conversations.workspaceRoomNames(
          fake.db as unknown as Transaction,
          workspaceId,
          me,
        ),
      ).toEqual(['chat:c-1', 'chat:s-1']);
    });
  });

  describe('leaveWorkspaceRooms', () => {
    it('takes the user’s sockets out of the rooms of the workspace’s direct conversations and self chats', async () => {
      const conversations = service([[{ id: 'c-1' }, { id: 'c-2' }], [], []]);

      await conversations.leaveWorkspaceRooms(me, workspaceId);

      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:c-1', 'chat:c-2']);
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('takes them out immediately, then puts them back when the user was invited again before the leave', async () => {
      const conversations = service([
        [{ id: 'c-1' }],
        [{ userId: me }],
        [{ userId: me }],
      ]);

      await conversations.leaveWorkspaceRooms(me, workspaceId);

      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:c-1']);
      expect(rooms.leave).toHaveBeenCalledOnce();
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:c-1']);
    });

    it('takes them out again when the user was removed while the join was checked', async () => {
      const conversations = service([
        [{ id: 'c-1' }],
        [{ userId: me }],
        [],
        [],
      ]);

      await conversations.leaveWorkspaceRooms(me, workspaceId);

      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:c-1']);
      expect(rooms.leave).toHaveBeenCalledTimes(2);
      expect(rooms.leave).toHaveBeenNthCalledWith(1, me, ['chat:c-1']);
      expect(rooms.leave).toHaveBeenNthCalledWith(2, me, ['chat:c-1']);
    });

    it('re-checks the membership when a late leave meets a new invitation', async () => {
      const conversations = service([
        [{ id: 'c-1' }],
        [{ userId: me }],
        [],
        [{ userId: me }],
        [{ userId: me }],
      ]);

      await conversations.leaveWorkspaceRooms(me, workspaceId);

      expect(rooms.join).toHaveBeenCalledTimes(2);
      expect(rooms.join).toHaveBeenLastCalledWith([me], ['chat:c-1']);
      expect(rooms.leave).toHaveBeenCalledTimes(2);
      expect(rooms.leave).toHaveBeenNthCalledWith(1, me, ['chat:c-1']);
      expect(rooms.leave).toHaveBeenNthCalledWith(2, me, ['chat:c-1']);
    });

    it('does not schedule another pass after a successful reconciliation', async () => {
      vi.useFakeTimers();
      const conversations = service([
        [{ id: 'c-1' }],
        [{ userId: me }],
        [{ userId: me }],
      ]);

      try {
        await conversations.leaveWorkspaceRooms(me, workspaceId);

        expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:c-1']);
        expect(rooms.join).toHaveBeenCalledWith([me], ['chat:c-1']);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('takes the known rooms out immediately when the room read fails', async () => {
      vi.useFakeTimers();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        select: () => {
          throw new DrizzleQueryError('select …', [me], new Error('timeout'));
        },
      });
      const failing = new ConversationsService(
        fake.db,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await expect(
          failing.leaveWorkspaceRooms(me, workspaceId, ['chat:c-1']),
        ).resolves.toBeUndefined();

        expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:c-1']);
        expect(rooms.leave).toHaveBeenCalledOnce();
        expect(rooms.join).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        error.mockRestore();
        vi.useRealTimers();
      }
    });

    it('fails closed without a background retry when the membership keeps changing', async () => {
      vi.useFakeTimers();
      const conversations = service([
        [{ id: 'c-1' }],
        [{ userId: me }],
        [],
        [{ userId: me }],
        [],
      ]);

      try {
        await conversations.leaveWorkspaceRooms(me, workspaceId);

        // After the attempts ran out the sockets are taken out again and no
        // delayed task is left to join them to a removed member's room.
        expect(rooms.join).toHaveBeenCalledTimes(2);
        expect(rooms.leave).toHaveBeenCalledTimes(3);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('takes the sockets out before the membership re-check fails', async () => {
      vi.useFakeTimers();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([[{ id: 'c-1' }]]);
      const select = fake.db.select.bind(fake.db);
      let reads = 0;
      Object.assign(fake.db, {
        select: () => {
          reads += 1;
          if (reads > 1) {
            throw new DrizzleQueryError('select …', [me], new Error('timeout'));
          }
          return select();
        },
      });
      const conversations = new ConversationsService(
        fake.db,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await expect(
          conversations.leaveWorkspaceRooms(me, workspaceId),
        ).resolves.toBeUndefined();

        expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:c-1']);
        expect(rooms.leave).toHaveBeenCalledOnce();
        expect(rooms.join).not.toHaveBeenCalled();
        expect(String(error.mock.calls[0][0])).toContain(
          'Query failed: timeout',
        );
        expect(String(error.mock.calls[0][0])).not.toContain(me);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        error.mockRestore();
        vi.useRealTimers();
      }
    });

    it('leaves the rooms it joined when the after-join re-check fails without retrying', async () => {
      vi.useFakeTimers();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([[{ id: 'c-1' }], [{ userId: me }]]);
      const select = fake.db.select.bind(fake.db);
      let reads = 0;
      Object.assign(fake.db, {
        select: () => {
          reads += 1;
          if (reads > 2) {
            throw new DrizzleQueryError('select …', [me], new Error('timeout'));
          }
          return select();
        },
      });
      const conversations = new ConversationsService(
        fake.db,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await expect(
          conversations.joinWorkspaceRooms(me, workspaceId),
        ).resolves.toBeUndefined();

        expect(rooms.join).toHaveBeenCalledWith([me], ['chat:c-1']);
        expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:c-1']);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        error.mockRestore();
        vi.useRealTimers();
      }
    });

    it('logs a failed query without its parameters and does not reject', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        select: () => {
          throw new DrizzleQueryError('select …', [me], new Error('timeout'));
        },
      });
      const failing = new ConversationsService(
        fake.db,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await expect(
          failing.leaveWorkspaceRooms(me, workspaceId),
        ).resolves.toBeUndefined();
        expect(rooms.leave).not.toHaveBeenCalled();
        expect(String(error.mock.calls[0][0])).toContain(
          'Query failed: timeout',
        );
        expect(String(error.mock.calls[0][0])).not.toContain(me);
      } finally {
        error.mockRestore();
      }
    });
  });
});
