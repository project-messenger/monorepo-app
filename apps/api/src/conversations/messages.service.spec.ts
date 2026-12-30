import { HttpException } from '@nestjs/common';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import {
  conversations,
  messageReactions,
  threadSubscriptions,
} from './conversations.table.js';
import { MessagesService, SYNC_PAGE_SIZE } from './messages.service.js';

// The database is fake (test/fake-database.ts): the lock, the snapshot and the
// unique index are checked against real PostgreSQL in
// test/direct-messages.e2e-spec.ts. Here — what the service answers.
describe('MessagesService', () => {
  const me = 'user-me';
  const other = 'user-other';
  const conversationId = 'c-1';
  const clientId = 'client-1';
  // The answer of findAccessibleConversation().
  const conversation = {
    id: conversationId,
    workspaceId: 'ws-1',
    kind: 'dm',
    dmUserA: other,
    dmUserB: me,
    lastSeq: '3',
  };
  const sourceConversationId = 'c-source';
  const selfConversation = {
    id: conversationId,
    workspaceId: 'ws-1',
    kind: 'self',
    dmUserA: null,
    dmUserB: null,
    lastSeq: '3',
  };
  const createdAt = new Date('2026-12-01T12:00:00Z');
  const row = (seq: string, overrides: object = {}) => ({
    id: `m-${seq}`,
    conversationId,
    seq,
    changeSeq: seq,
    clientId: `client-${seq}`,
    kind: 'user' as const,
    userId: me,
    text: 'Hi',
    editedAt: null as Date | null,
    deletedAt: null as Date | null,
    savedFromConversationId: null as string | null,
    savedFromMessageId: null as string | null,
    parentId: null as string | null,
    replyToMessageId: null as string | null,
    createdAt,
    ...overrides,
  });
  const asMessage = (
    r: ReturnType<typeof row>,
    summary: {
      replyCount?: number;
      lastReplyAt?: string | null;
      replyParticipantIds?: string[];
    } = {},
    mentions: { userId: string; name: string }[] = [],
    reactions: { emoji: string; userIds: string[] }[] = [],
    thread: { subscribed?: boolean; unreadCount?: number } = {},
    replyTo: {
      id: string;
      userId: string | null;
      kind: string;
      text: string;
      deletedAt: string | null;
    } | null = null,
  ) => ({
    id: r.id,
    conversationId: r.conversationId,
    seq: r.seq,
    changeSeq: r.changeSeq,
    clientId: r.clientId,
    kind: r.kind,
    userId: r.userId,
    text: r.text,
    mentions: r.kind === 'user' && r.deletedAt === null ? mentions : [],
    reactions: r.kind === 'user' && r.deletedAt === null ? reactions : [],
    savedFrom:
      r.savedFromConversationId !== null && r.savedFromMessageId !== null
        ? {
            conversationId: r.savedFromConversationId,
            messageId: r.savedFromMessageId,
          }
        : null,
    editedAt: r.editedAt?.toISOString() ?? null,
    deletedAt: r.deletedAt?.toISOString() ?? null,
    parentId: r.parentId,
    replyToMessageId: r.replyToMessageId,
    replyTo,
    replyCount: summary.replyCount ?? 0,
    lastReplyAt: summary.lastReplyAt ?? null,
    replyParticipantIds: summary.replyParticipantIds ?? [],
    threadSubscribed: thread.subscribed ?? false,
    threadUnreadCount: thread.unreadCount ?? 0,
    createdAt: r.createdAt.toISOString(),
  });

  const rooms = {
    emitUpdatedMessage: vi.fn(),
    emitMessagePinned: vi.fn(),
    emitMessageUnpinned: vi.fn(),
    emitNotificationChanged: vi.fn(),
    emitThreadStateUpdated: vi.fn(),
  };
  let queries: FakeQuery[];
  function service(
    answers: unknown[][],
    reactions: { messageId: string; userId: string; emoji: string }[] = [],
    threadStates: unknown[][] = [],
  ) {
    let threadCursor = 0;
    const fake = fakeDatabase(
      answers,
      new Map<unknown, unknown[] | (() => unknown[])>([
        [messageReactions, reactions],
        [threadSubscriptions, () => threadStates[threadCursor++] ?? []],
      ]),
    );
    queries = fake.queries;
    rooms.emitUpdatedMessage.mockClear();
    rooms.emitMessagePinned.mockClear();
    rooms.emitMessageUnpinned.mockClear();
    rooms.emitNotificationChanged.mockClear();
    rooms.emitThreadStateUpdated.mockClear();
    return new MessagesService(fake.db, rooms as never);
  }
  const writes = () => queries.filter((query) => query.kind !== 'select');
  const payload = { conversationId, clientId, text: 'Hi' };

  describe('send', () => {
    it('answers not_found without access, and writes nothing', async () => {
      const messages = service([[]]);

      expect(await messages.send(me, payload)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(writes()).toEqual([]);
    });

    it('returns the saved message on a retry with the same clientId', async () => {
      const saved = row('2', { clientId });
      const messages = service([[conversation], [saved], [], []]);

      expect(await messages.send(me, payload)).toEqual({
        ok: true,
        message: asMessage(saved),
      });
      expect(writes()).toEqual([]);
    });

    it('returns reaction userIds on a retry without per-recipient reaction data', async () => {
      const saved = row('2', { clientId });
      const messages = service(
        [[conversation], [saved], [], []],
        [
          { messageId: saved.id, userId: other, emoji: '👍' },
          { messageId: saved.id, userId: me, emoji: '👍' },
        ],
      );

      const result = await messages.sendWithKind(me, payload);

      expect(result).toMatchObject({
        ok: true,
        message: asMessage(
          saved,
          {},
          [],
          [{ emoji: '👍', userIds: [other, me] }],
        ),
      });
      expect(result.ok && 'reactionUsersByEmoji' in result).toBe(false);
      expect(writes()).toEqual([]);
    });

    it('returns the current thread summary when a root is returned on retry', async () => {
      const saved = row('2', { clientId });
      const replyAt = new Date('2026-12-01T12:05:00Z');
      const messages = service([
        [conversation],
        [saved],
        [{ parentId: saved.id, replyCount: 2, lastReplyAt: replyAt }],
        [
          {
            parentId: saved.id,
            userId: other,
            createdAt: new Date('2026-12-01T12:03:00Z'),
            seq: '5',
            id: 'm-5',
          },
          {
            parentId: saved.id,
            userId: me,
            createdAt: replyAt,
            seq: '6',
            id: 'm-6',
          },
        ],
      ]);

      expect(await messages.send(me, payload)).toEqual({
        ok: true,
        message: asMessage(saved, {
          replyCount: 2,
          lastReplyAt: replyAt.toISOString(),
          replyParticipantIds: [me, other],
        }),
      });
      expect(writes()).toEqual([]);
    });

    it('refuses a clientId already used in another conversation', async () => {
      const saved = row('2', { clientId, conversationId: 'c-2' });
      const messages = service([[conversation], [saved], [], []]);

      expect(await messages.send(me, payload)).toEqual({
        ok: false,
        error: 'invalid_payload',
      });
      expect(writes()).toEqual([]);
      // The conversation check comes before the thread summary: no aggregate
      // queries for a conversation other than the locked target.
      expect(queries).toHaveLength(2);
    });

    it('answers read_only when the other person has left the workspace', async () => {
      const messages = service([[conversation], [], []]);

      expect(await messages.send(me, payload)).toEqual({
        ok: false,
        error: 'read_only',
      });
      expect(writes()).toEqual([]);
    });

    it('takes the next number of the conversation for seq and changeSeq', async () => {
      const saved = row('4', { clientId });
      const messages = service([
        [conversation],
        [],
        [{ userId: other }],
        [{ lastSeq: '4' }],
        [saved],
      ]);

      const ack = await messages.send(me, payload);

      expect(ack).toEqual({ ok: true, message: asMessage(saved) });
      expect(writes().map((query) => query.kind)).toEqual(['update', 'insert']);
      expect(writes()[1].args.values).toEqual({
        conversationId,
        userId: me,
        clientId,
        seq: '4',
        changeSeq: '4',
        text: 'Hi',
        savedFromConversationId: null,
        savedFromMessageId: null,
        parentId: null,
        replyToMessageId: null,
      });
    });

    it('saves a reply to a root user message of the same conversation', async () => {
      const parent = row('1');
      const reply = row('5', {
        clientId,
        parentId: parent.id,
        text: 'Reply',
      });
      const messages = service([
        [selfConversation],
        [],
        [{ id: parent.id }],
        [{ lastSeq: '5', lastMessageAt: createdAt }],
        [reply],
      ]);

      const ack = await messages.sendWithKind(me, {
        ...payload,
        text: 'Reply',
        parentId: parent.id,
      });

      expect(ack).toEqual({
        ok: true,
        message: asMessage(reply),
        conversationKind: 'self',
      });
      expect(writes().map((query) => query.kind)).toEqual(['update', 'insert']);
      expect(writes()[1].args.values).toMatchObject({
        parentId: parent.id,
        seq: '5',
        changeSeq: '5',
        text: 'Reply',
      });
    });

    it('refuses a parent that is not a root user message of the conversation', async () => {
      const messages = service([[selfConversation], [], []]);

      expect(await messages.send(me, { ...payload, parentId: '42' })).toEqual({
        ok: false,
        error: 'invalid_payload',
      });
      expect(writes()).toEqual([]);
    });

    it('returns the saved reply with its own parentId on a retry with another parentId', async () => {
      const saved = row('5', { clientId, parentId: 'm-1' });
      const messages = service([[conversation], [saved]]);

      expect(await messages.send(me, { ...payload, parentId: '999' })).toEqual({
        ok: true,
        message: asMessage(saved),
      });
      expect(writes()).toEqual([]);
      // Only access, the clientId lookup and the reaction lookup of the
      // returned message: the parent in the retry was not checked (and did
      // not need to exist).
      expect(queries).toHaveLength(3);
    });

    it('saves the source and the source text of a copy in the self chat', async () => {
      const saved = row('4', {
        clientId,
        text: 'Original text',
        savedFromConversationId: sourceConversationId,
        savedFromMessageId: '7',
      });
      const messages = service([
        [selfConversation],
        [{ id: '7', text: 'Original text' }],
        [],
        [selfConversation],
        [],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
      ]);

      const ack = await messages.send(me, {
        ...payload,
        text: 'Ignored client text',
        savedFrom: { conversationId: sourceConversationId, messageId: '7' },
      });

      expect(ack).toEqual({
        ok: true,
        message: {
          ...asMessage(saved),
          savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        },
      });
      expect(writes()[1].args.values).toMatchObject({
        text: 'Original text',
        savedFromConversationId: sourceConversationId,
        savedFromMessageId: '7',
        parentId: null,
      });
    });

    it('refuses savedFrom outside the self chat', async () => {
      const messages = service([[conversation]]);

      expect(
        await messages.send(me, {
          ...payload,
          savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        }),
      ).toEqual({ ok: false, error: 'invalid_payload' });
      expect(writes()).toEqual([]);
    });

    it('answers not_found when the source conversation is not accessible', async () => {
      const messages = service([
        [selfConversation],
        [],
        [selfConversation],
        [],
      ]);

      expect(
        await messages.send(me, {
          ...payload,
          savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(writes()).toEqual([]);
      // The source access check and message read are one query; the fallback
      // then locks the target before reading the retry: a first send already
      // holding it must commit before this lookup.
      expect(queries[2].args.for).toBe('update');
    });

    it('answers not_found when the source message is not in that conversation', async () => {
      const messages = service([
        [selfConversation],
        [],
        [selfConversation],
        [],
      ]);

      expect(
        await messages.send(me, {
          ...payload,
          savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(writes()).toEqual([]);
      expect(queries[2].args.for).toBe('update');
    });

    it('returns the saved copy on a retry after the source conversation is gone', async () => {
      const savedFrom = {
        conversationId: sourceConversationId,
        messageId: '7',
      };
      const saved = row('4', {
        clientId,
        savedFromConversationId: savedFrom.conversationId,
        savedFromMessageId: savedFrom.messageId,
      });
      const messages = service([
        [selfConversation],
        [],
        [selfConversation],
        [saved],
        [],
        [],
      ]);

      expect(await messages.send(me, { ...payload, savedFrom })).toEqual({
        ok: true,
        message: asMessage(saved),
      });
      expect(writes()).toEqual([]);
    });

    it('returns the saved copy on a retry after the source message is gone', async () => {
      const savedFrom = {
        conversationId: sourceConversationId,
        messageId: '7',
      };
      const saved = row('4', {
        clientId,
        savedFromConversationId: savedFrom.conversationId,
        savedFromMessageId: savedFrom.messageId,
      });
      const messages = service([
        [selfConversation],
        [],
        [selfConversation],
        [saved],
        [],
        [],
      ]);

      expect(await messages.send(me, { ...payload, savedFrom })).toEqual({
        ok: true,
        message: asMessage(saved),
      });
      expect(writes()).toEqual([]);
    });

    it('reports the target conversation kind from the save for the gateway', async () => {
      const saved = row('4', { clientId });
      const dm = service([
        [conversation],
        [],
        [{ userId: other }],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
      ]);
      expect(await dm.sendWithKind(me, payload)).toEqual({
        ok: true,
        message: asMessage(saved),
        conversationKind: 'dm',
      });

      const selfSaved = row('4', { clientId });
      const self = service([
        [selfConversation],
        [],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [selfSaved],
      ]);
      expect(await self.sendWithKind(me, payload)).toEqual({
        ok: true,
        message: asMessage(selfSaved),
        conversationKind: 'self',
      });
    });

    describe('when the same clientId was saved at the same moment', () => {
      function uniqueViolation() {
        const cause = new DatabaseError('duplicate key value', 0, 'error');
        cause.code = '23505';
        cause.constraint = 'messages_user_client_id_unique';
        return new DrizzleQueryError('insert …', [], cause);
      }

      function racing(answers: unknown[][], err: Error) {
        const fake = fakeDatabase(
          answers,
          new Map<unknown, unknown[] | (() => unknown[])>([
            [messageReactions, []],
            [threadSubscriptions, []],
          ]),
        );
        Object.assign(fake.db, { transaction: () => Promise.reject(err) });
        return new MessagesService(fake.db, rooms as never);
      }

      it('returns the message saved by the other try', async () => {
        const saved = row('4', { clientId });
        const messages = racing(
          [
            [saved],
            [],
            [],
            [{ kind: 'dm' }],
            [saved],
            [],
            [],
            [{ kind: 'dm' }],
          ],
          uniqueViolation(),
        );

        expect(await messages.send(me, payload)).toEqual({
          ok: true,
          message: asMessage(saved),
        });
        expect(await messages.sendWithKind(me, payload)).toEqual({
          ok: true,
          message: asMessage(saved),
          conversationKind: 'dm',
        });
      });

      it('refuses it when that message is in another conversation', async () => {
        const saved = row('4', { clientId, conversationId: 'c-2' });
        const messages = racing([[saved], [], []], uniqueViolation());

        expect(await messages.send(me, payload)).toEqual({
          ok: false,
          error: 'invalid_payload',
        });
      });

      it('rejects on any other database error', async () => {
        const messages = racing([], new Error('connection refused'));

        await expect(messages.send(me, payload)).rejects.toThrow(
          'connection refused',
        );
      });
    });

    it('retries the transaction after a PostgreSQL deadlock', async () => {
      const cause = new DatabaseError('deadlock detected', 0, 'error');
      cause.code = '40P01';
      const deadlock = new DrizzleQueryError('insert …', [], cause);
      const saved = row('4', { clientId });
      const fake = fakeDatabase(
        [[conversation], [], [{ userId: other }], [{ lastSeq: '4' }], [saved]],
        new Map<unknown, unknown[] | (() => unknown[])>([
          [messageReactions, []],
          [threadSubscriptions, []],
        ]),
      );
      const transaction = fake.db.transaction.bind(fake.db);
      let attempts = 0;
      Object.assign(fake.db, {
        transaction: (...args: Parameters<typeof transaction>) => {
          attempts += 1;
          if (attempts === 1) return Promise.reject(deadlock);
          return transaction(...args);
        },
      });
      const messages = new MessagesService(fake.db, rooms as never);

      expect(await messages.send(me, payload)).toEqual({
        ok: true,
        message: asMessage(saved),
      });
      expect(attempts).toBe(2);
    });

    it('answers not_found when the saved source was deleted before the insert', async () => {
      const cause = new DatabaseError('foreign key violation', 0, 'error');
      cause.code = '23503';
      cause.constraint = 'messages_saved_from_fk';
      const err = new DrizzleQueryError('insert …', [], cause);
      const fake = fakeDatabase([]);
      Object.assign(fake.db, { transaction: () => Promise.reject(err) });
      const messages = new MessagesService(fake.db, rooms as never);

      expect(
        await messages.send(me, {
          ...payload,
          savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        }),
      ).toEqual({ ok: false, error: 'not_found' });
    });
  });

  describe('edit', () => {
    const editedAt = new Date('2026-12-01T12:30:00Z');
    const updated = () =>
      row('2', { changeSeq: '4', text: 'Edited', editedAt });
    const errorOf = (promise: Promise<unknown>) =>
      promise.catch((err: unknown) => err);

    it('answers 404 without access and writes nothing', async () => {
      const messages = service([[]]);

      const error = await errorOf(
        messages.edit(me, conversationId, 'm-2', 'x'),
      );

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(404);
      expect(writes()).toEqual([]);
      expect(rooms.emitUpdatedMessage).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing message', async () => {
      const messages = service([[conversation], []]);

      const error = await errorOf(
        messages.edit(me, conversationId, 'm-2', 'x'),
      );

      expect((error as HttpException).getStatus()).toBe(404);
      expect(writes()).toEqual([]);
    });

    it('answers 403 for a message of another author', async () => {
      const messages = service([[conversation], [row('2', { userId: other })]]);

      const error = await errorOf(
        messages.edit(me, conversationId, 'm-2', 'x'),
      );

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(403);
      expect((error as HttpException).getResponse()).toMatchObject({
        errorCode: 'message_not_author',
      });
      expect(writes()).toEqual([]);
    });

    it('answers 409 for a system or integration message', async () => {
      for (const kind of ['system', 'integration'] as const) {
        const messages = service([
          [conversation],
          [row('2', { kind, userId: null })],
        ]);

        const error = await errorOf(
          messages.edit(me, conversationId, 'm-2', 'x'),
        );

        expect((error as HttpException).getStatus()).toBe(409);
        expect((error as HttpException).getResponse()).toMatchObject({
          errorCode: 'message_not_editable',
        });
        expect(writes()).toEqual([]);
      }
    });

    it('answers 409 for a deleted message', async () => {
      const messages = service([
        [conversation],
        [row('2', { text: '', deletedAt: editedAt })],
      ]);

      const error = await errorOf(
        messages.edit(me, conversationId, 'm-2', 'x'),
      );

      expect((error as HttpException).getStatus()).toBe(409);
      expect((error as HttpException).getResponse()).toMatchObject({
        errorCode: 'message_not_editable',
      });
      expect(writes()).toEqual([]);
    });

    it('updates text, editedAt and changeSeq, keeps the summary and emits', async () => {
      const current = row('2');
      const summary = {
        parentId: current.id,
        replyCount: 1,
        lastReplyAt: editedAt,
      };
      const messages = service([
        [conversation],
        [current],
        [],
        [{ lastSeq: '4' }],
        [updated()],
        [summary],
        [
          {
            parentId: current.id,
            userId: other,
            createdAt: editedAt,
            seq: '3',
            id: 'm-3',
          },
        ],
      ]);

      const message = await messages.edit(
        me,
        conversationId,
        current.id,
        'Edited',
      );

      expect(message).toEqual(
        asMessage(updated(), {
          replyCount: 1,
          lastReplyAt: editedAt.toISOString(),
          replyParticipantIds: [other],
        }),
      );
      expect(writes().map((query) => query.kind)).toEqual(['update', 'update']);
      expect(writes()[0].args.set).toEqual({
        lastSeq: sql`${conversations.lastSeq} + 1`,
      });
      expect(writes()[1].args.set).toEqual({
        text: 'Edited',
        editedAt: sql`clock_timestamp()`,
        changeSeq: '4',
      });
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('emits to the owner room in a self chat', async () => {
      const current = row('2', { parentId: 'm-1' });
      const saved = { ...current, changeSeq: '4', text: 'Edited', editedAt };
      const messages = service([
        [selfConversation],
        [current],
        [],
        [{ lastSeq: '4' }],
        [saved],
      ]);

      const message = await messages.edit(
        me,
        conversationId,
        current.id,
        'Edited',
      );

      expect(message).toEqual(asMessage(saved));
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, me);
    });
  });

  describe('remove', () => {
    const deletedAt = new Date('2026-12-01T12:40:00Z');
    const editedAt = new Date('2026-12-01T12:30:00Z');
    const tombstone = (overrides: object = {}) =>
      row('2', {
        changeSeq: '4',
        text: '',
        editedAt,
        deletedAt,
        ...overrides,
      });
    const errorOf = (promise: Promise<unknown>) =>
      promise.catch((err: unknown) => err);

    it('answers 404 without access and writes nothing', async () => {
      const messages = service([[]]);

      const error = await errorOf(messages.remove(me, conversationId, 'm-2'));

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(404);
      expect(writes()).toEqual([]);
      expect(rooms.emitUpdatedMessage).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing message', async () => {
      const messages = service([[conversation], []]);

      const error = await errorOf(messages.remove(me, conversationId, 'm-2'));

      expect((error as HttpException).getStatus()).toBe(404);
      expect(writes()).toEqual([]);
    });

    it('answers 403 for a message of another author', async () => {
      const messages = service([[conversation], [row('2', { userId: other })]]);

      const error = await errorOf(messages.remove(me, conversationId, 'm-2'));

      expect((error as HttpException).getStatus()).toBe(403);
      expect((error as HttpException).getResponse()).toMatchObject({
        errorCode: 'message_not_author',
      });
      expect(writes()).toEqual([]);
    });

    it('answers 409 for a system or integration message', async () => {
      for (const kind of ['system', 'integration'] as const) {
        const messages = service([
          [conversation],
          [row('2', { kind, userId: null })],
        ]);

        const error = await errorOf(messages.remove(me, conversationId, 'm-2'));

        expect((error as HttpException).getStatus()).toBe(409);
        expect((error as HttpException).getResponse()).toMatchObject({
          errorCode: 'message_not_deletable',
        });
        expect(writes()).toEqual([]);
      }
    });

    it('leaves a tombstone, clears saved copies and task sources, and emits', async () => {
      const current = row('2', { editedAt });
      const messages = service([
        [conversation],
        [current],
        [{ lastSeq: '4' }],
        [tombstone()],
        [],
        [],
        [],
        [],
        [],
        [],
        [],
        [],
      ]);

      const message = await messages.remove(me, conversationId, current.id);

      expect(message).toEqual(asMessage(tombstone()));
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'update',
        'update',
        'delete',
        'delete',
        'delete',
        'delete',
      ]);
      expect(writes()[1].args.set).toEqual({
        text: '',
        deletedAt: sql`clock_timestamp()`,
        changeSeq: '4',
      });
      expect(writes()[2].args.set).toEqual({
        savedFromConversationId: null,
        savedFromMessageId: null,
      });
      expect(writes()[3].args.set).toEqual({
        sourceConversationId: null,
        sourceMessageId: null,
      });
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('returns the same tombstone without writing and re-emits it on a repeat', async () => {
      const deleted = tombstone();
      const messages = service([[conversation], [deleted], [], []]);

      const message = await messages.remove(me, conversationId, deleted.id);

      expect(message).toEqual(asMessage(deleted));
      expect(writes()).toEqual([]);
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('emits to the owner room in a self chat', async () => {
      const current = row('2', { parentId: 'm-1' });
      const saved = tombstone({ parentId: 'm-1' });
      const messages = service([
        [selfConversation],
        [current],
        [{ lastSeq: '4' }],
        [saved],
        [],
        [],
        [],
        [],
        [],
        [],
        [],
        [],
      ]);

      const message = await messages.remove(me, conversationId, current.id);

      expect(message).toEqual(asMessage(saved));
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, me);
    });
  });

  describe('checkTypingAccess', () => {
    it('returns false without access', async () => {
      const messages = service([[]]);

      expect(await messages.checkTypingAccess(me, conversationId)).toBe(false);
      expect(writes()).toEqual([]);
      expect(queries).toHaveLength(1);
    });

    it('returns false when the other person has left the workspace', async () => {
      const messages = service([[conversation], []]);

      expect(await messages.checkTypingAccess(me, conversationId)).toBe(false);
      expect(writes()).toEqual([]);
    });

    it('allows typing in a DM whose other person is still in the workspace', async () => {
      const messages = service([[conversation], [{ userId: other }]]);

      expect(await messages.checkTypingAccess(me, conversationId)).toBe(true);
      expect(writes()).toEqual([]);
      expect(queries).toHaveLength(2);
    });

    it('does not check a DM counterpart for a self chat', async () => {
      const messages = service([[selfConversation]]);

      expect(await messages.checkTypingAccess(me, conversationId)).toBe(true);
      expect(writes()).toEqual([]);
      expect(queries).toHaveLength(1);
    });

    it('allows typing in a thread whose root is in the same conversation', async () => {
      const messages = service([
        [conversation],
        [{ userId: other }],
        [{ id: 'm-2' }],
      ]);

      expect(await messages.checkTypingAccess(me, conversationId, 'm-2')).toBe(
        true,
      );
      expect(writes()).toEqual([]);
      expect(queries).toHaveLength(3);
    });

    it('rejects typing when the thread root query finds no row', async () => {
      const messages = service([[conversation], [{ userId: other }], []]);

      expect(await messages.checkTypingAccess(me, conversationId, 'm-2')).toBe(
        false,
      );
      expect(writes()).toEqual([]);
      expect(queries).toHaveLength(3);
    });

    it('does not look up a thread root without access or in a read-only DM', async () => {
      const noAccess = service([[]]);
      expect(await noAccess.checkTypingAccess(me, conversationId, 'm-2')).toBe(
        false,
      );
      expect(queries).toHaveLength(1);

      const readOnly = service([[conversation], []]);
      expect(await readOnly.checkTypingAccess(me, conversationId, 'm-2')).toBe(
        false,
      );
      expect(queries).toHaveLength(2);
    });

    it('rejects when the database fails', async () => {
      const messages = service([]);

      await expect(
        messages.checkTypingAccess(me, conversationId),
      ).rejects.toThrow('fakeDatabase: no answer left for a select');
    });
  });

  describe('sync', () => {
    const request = { conversationId, afterChangeSeq: '1' };

    it('answers not_found without access', async () => {
      const messages = service([[]]);

      expect(await messages.sync(me, request)).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it('gives the changes and the counter read with them, with the root summary', async () => {
      const root = row('2');
      const reply = row('3', { parentId: root.id });
      const replyAt = new Date('2026-12-01T12:05:00Z');
      const messages = service([
        [conversation],
        [root, reply],
        [{ parentId: root.id, replyCount: 2, lastReplyAt: replyAt }],
        [
          {
            parentId: root.id,
            userId: other,
            createdAt: new Date('2026-12-01T12:04:00Z'),
            seq: '4',
            id: 'm-4',
          },
          {
            parentId: root.id,
            userId: me,
            createdAt: replyAt,
            seq: '3',
            id: 'm-3',
          },
        ],
      ]);

      expect(await messages.sync(me, request)).toEqual({
        ok: true,
        messages: [
          asMessage(root, {
            replyCount: 2,
            lastReplyAt: replyAt.toISOString(),
            replyParticipantIds: [me, other],
          }),
          asMessage(reply),
        ],
        hasMore: false,
        lastChangeSeq: '3',
      });
    });

    it('gives one page and says there is more', async () => {
      const rows = Array.from({ length: SYNC_PAGE_SIZE + 1 }, (_, i) =>
        row(String(i + 2)),
      );
      const messages = service([[conversation], rows, [], []]);

      const ack = await messages.sync(me, request);

      expect(ack).toMatchObject({ ok: true, hasMore: true });
      expect(ack.ok && ack.messages).toHaveLength(SYNC_PAGE_SIZE);
    });
  });

  describe('addSystemMessage', () => {
    it('takes the next seq and writes a system message without an author', async () => {
      const fake = fakeDatabase([
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [
          row('4', {
            kind: 'system',
            userId: null,
            clientId: '00000000-0000-4000-8000-000000000001',
            text: 'Ann присоединился',
          }),
        ],
      ]);
      const messages = new MessagesService(fake.db, rooms as never);

      const message = await messages.addSystemMessage(
        fake.db as never,
        conversationId,
        'Ann присоединился',
      );

      expect(message).toMatchObject({
        id: 'm-4',
        conversationId,
        seq: '4',
        changeSeq: '4',
        kind: 'system',
        userId: null,
        text: 'Ann присоединился',
        savedFrom: null,
        parentId: null,
        replyCount: 0,
        lastReplyAt: null,
        replyParticipantIds: [],
        createdAt: createdAt.toISOString(),
      });
      const [update, insert] = fake.queries;
      expect(update.kind).toBe('update');
      expect(insert.kind).toBe('insert');
      expect(insert.args.values).toMatchObject({
        conversationId,
        kind: 'system',
        userId: null,
        seq: '4',
        changeSeq: '4',
        text: 'Ann присоединился',
        parentId: null,
        createdAt,
      });
      expect(insert.args.values).toHaveProperty('clientId');
    });
  });

  describe('addIntegrationMessage', () => {
    it('writes an integration root without an author', async () => {
      const fake = fakeDatabase([
        [{ lastSeq: '5', lastMessageAt: createdAt }],
        [
          row('5', {
            kind: 'integration',
            userId: null,
            clientId: '00000000-0000-4000-8000-000000000002',
            text: 'PR открыт.',
          }),
        ],
      ]);
      const messages = new MessagesService(fake.db, rooms as never);

      const result = await messages.addIntegrationMessage(
        fake.db as never,
        conversationId,
        'PR открыт.',
      );

      expect(result.notificationChanges).toEqual([]);
      expect(result.threadStateChanges).toEqual([]);
      expect(result.message).toMatchObject({
        id: 'm-5',
        seq: '5',
        changeSeq: '5',
        kind: 'integration',
        userId: null,
        text: 'PR открыт.',
        parentId: null,
        replyCount: 0,
      });
      const [update, insert] = fake.queries;
      expect(update.kind).toBe('update');
      expect(insert.kind).toBe('insert');
      expect(insert.args.values).toMatchObject({
        conversationId,
        kind: 'integration',
        userId: null,
        seq: '5',
        changeSeq: '5',
        text: 'PR открыт.',
        parentId: null,
        createdAt,
      });
    });

    it('replies under a root message and refuses a missing or nested parent', async () => {
      const fake = fakeDatabase([
        [{ id: 'm-4' }],
        [{ lastSeq: '5', lastMessageAt: createdAt }],
        [
          row('5', {
            kind: 'integration',
            userId: null,
            clientId: '00000000-0000-4000-8000-000000000003',
            text: 'Проверки завершены.',
            parentId: 'm-4',
          }),
        ],
        [],
      ]);
      const messages = new MessagesService(fake.db, rooms as never);

      const result = await messages.addIntegrationMessage(
        fake.db as never,
        conversationId,
        'Проверки завершены.',
        'm-4',
      );

      expect(result).toEqual({
        message: expect.objectContaining({
          kind: 'integration',
          userId: null,
          parentId: 'm-4',
        }),
        notificationChanges: [],
        threadStateChanges: [],
      });
      const empty = fakeDatabase([[]]);
      const missing = new MessagesService(empty.db, rooms as never);
      const error: unknown = await missing
        .addIntegrationMessage(
          empty.db as never,
          conversationId,
          'Ответ',
          'm-404',
        )
        .catch((err: unknown) => err);
      expect(empty.queries.filter((q) => q.kind !== 'select')).toEqual([]);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(404);
    });

    it('notifies subscribers of an integration reply with a null actor and updates their state', async () => {
      const subscriber = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const parent = row('4');
      const reply = row('5', {
        kind: 'integration',
        userId: null,
        clientId: '00000000-0000-4000-8000-000000000004',
        text: 'Проверки завершены.',
        parentId: parent.id,
      });
      const fake = fakeDatabase(
        [
          [{ id: parent.id }],
          [{ lastSeq: '5', lastMessageAt: createdAt }],
          [reply],
          [{ id: subscriber }],
          [{ id: 'notification-integration', recipientId: subscriber }],
        ],
        new Map<unknown, unknown[] | (() => unknown[])>([
          [messageReactions, []],
          [
            threadSubscriptions,
            [{ userId: subscriber, lastReadSeq: '4', unreadCount: 1 }],
          ],
        ]),
      );
      const messages = new MessagesService(fake.db, rooms as never);

      const result = await messages.addIntegrationMessage(
        fake.db,
        conversationId,
        'Проверки завершены.',
        parent.id,
      );
      expect(result.message).toMatchObject({
        id: reply.id,
        kind: 'integration',
        userId: null,
        parentId: parent.id,
      });
      expect(result.notificationChanges).toEqual([
        {
          userId: subscriber,
          change: {
            kind: 'created',
            type: 'thread_reply',
            notificationId: 'notification-integration',
            conversationId,
            messageId: reply.id,
            rootMessageId: parent.id,
          },
        },
      ]);
      expect(result.threadStateChanges).toEqual([
        {
          userId: subscriber,
          payload: {
            conversationId,
            rootMessageId: parent.id,
            subscribed: true,
            lastReadSeq: '4',
            unreadCount: 1,
          },
        },
      ]);
      const inserts = fake.queries
        .filter((query) => query.kind === 'insert')
        .map((query) => query.args.values);
      expect(inserts).toHaveLength(2);
      expect(inserts[0]).toMatchObject({
        conversationId,
        kind: 'integration',
        userId: null,
        clientId: expect.any(String),
        seq: '5',
        changeSeq: '5',
        text: 'Проверки завершены.',
        parentId: parent.id,
        createdAt,
      });
      expect(inserts[1]).toEqual([
        {
          recipientId: subscriber,
          type: 'thread_reply',
          conversationId,
          messageId: reply.id,
          actorId: null,
        },
      ]);
    });
  });

  describe('findPage', () => {
    it('answers 404 without access', async () => {
      const messages = service([[]]);

      const error: unknown = await messages
        .findPage(me, conversationId, { limit: 50 })
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(404);
    });

    it('gives the latest root messages oldest first and says there are older ones', async () => {
      // The query gives the newest first, one more than the limit.
      const messages = service([
        [conversation],
        [row('3'), row('2'), row('1')],
        [],
        [],
      ]);

      expect(await messages.findPage(me, conversationId, { limit: 2 })).toEqual(
        {
          messages: [asMessage(row('2')), asMessage(row('3'))],
          hasMore: true,
          lastChangeSeq: '3',
        },
      );
    });

    it('fills the thread summary of roots on the page', async () => {
      const root = row('2');
      const replyAt = new Date('2026-12-01T12:05:00Z');
      const messages = service([
        [conversation],
        [root],
        [{ parentId: root.id, replyCount: 1, lastReplyAt: replyAt }],
        [
          {
            parentId: root.id,
            userId: other,
            createdAt: replyAt,
            seq: '5',
            id: 'm-5',
          },
        ],
      ]);

      expect(await messages.findPage(me, conversationId, { limit: 2 })).toEqual(
        {
          messages: [
            asMessage(root, {
              replyCount: 1,
              lastReplyAt: replyAt.toISOString(),
              replyParticipantIds: [other],
            }),
          ],
          hasMore: false,
          lastChangeSeq: '3',
        },
      );
    });

    it('orders reply participants by their own latest reply, newest first', async () => {
      const root = row('2');
      const replyAt = new Date('2026-12-01T12:05:00Z');
      const messages = service([
        [conversation],
        [root],
        [{ parentId: root.id, replyCount: 4, lastReplyAt: replyAt }],
        [
          // One row per author with their latest reply; same time is broken
          // by the later seq.
          {
            parentId: root.id,
            userId: me,
            createdAt: replyAt,
            seq: '4',
            id: '40',
          },
          {
            parentId: root.id,
            userId: other,
            createdAt: replyAt,
            seq: '5',
            id: '50',
          },
        ],
      ]);

      expect(await messages.findPage(me, conversationId, { limit: 2 })).toEqual(
        {
          messages: [
            asMessage(root, {
              replyCount: 4,
              lastReplyAt: replyAt.toISOString(),
              replyParticipantIds: [other, me],
            }),
          ],
          hasMore: false,
          lastChangeSeq: '3',
        },
      );
    });

    it('says there is nothing older on the last page', async () => {
      const messages = service([[conversation], [row('1')], [], []]);

      expect(
        await messages.findPage(me, conversationId, {
          limit: 2,
          beforeSeq: '2',
        }),
      ).toMatchObject({ hasMore: false, messages: [asMessage(row('1'))] });
    });
  });

  describe('findReplies', () => {
    it('answers 404 without access', async () => {
      const messages = service([[]]);

      const error: unknown = await messages
        .findReplies(me, conversationId, 'm-1', { limit: 50 })
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(404);
    });

    it('answers 404 when messageId is not a root user message of the conversation', async () => {
      const messages = service([[conversation], []]);

      const error: unknown = await messages
        .findReplies(me, conversationId, 'm-1', { limit: 50 })
        .catch((err: unknown) => err);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(404);
      expect(writes()).toEqual([]);
    });

    it('answers an empty thread', async () => {
      const messages = service([[conversation], [{ id: 'm-1' }], []]);

      expect(
        await messages.findReplies(me, conversationId, 'm-1', { limit: 50 }),
      ).toEqual({
        messages: [],
        hasMore: false,
        lastChangeSeq: '3',
      });
    });

    it('gives replies oldest first with the empty summary and says there are older ones', async () => {
      const root = row('1');
      const reply2 = row('4', { parentId: root.id });
      const reply3 = row('5', { parentId: root.id });
      const reply4 = row('6', { parentId: root.id });
      const messages = service([
        [conversation],
        [{ id: root.id }],
        [reply4, reply3, reply2],
      ]);

      expect(
        await messages.findReplies(me, conversationId, root.id, { limit: 2 }),
      ).toEqual({
        messages: [asMessage(reply3), asMessage(reply4)],
        hasMore: true,
        lastChangeSeq: '3',
      });
    });
  });

  describe('mentions (KAN-154)', () => {
    const sender = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const mentioned = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const another = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const outsider = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const groupConversation = {
      id: conversationId,
      workspaceId: 'ws-1',
      kind: 'group',
      dmUserA: null,
      dmUserB: null,
      lastSeq: '3',
    };
    const token = (id: string) => `<@${id}>`;
    const authored = (seq: string, overrides: object = {}) =>
      row(seq, { userId: sender, ...overrides });
    const editedAt = new Date('2026-12-01T12:30:00Z');
    const deletedAt = new Date('2026-12-01T12:40:00Z');
    const errorOf = (promise: Promise<unknown>) =>
      promise.catch((err: unknown) => err);

    it('stores mentions, returns names and notifies other mentioned users after commit', async () => {
      const text = `Hi ${token(mentioned)} and ${token(sender)} and ${token(mentioned)}`;
      const saved = authored('4', { clientId, text });
      const messages = service([
        [groupConversation],
        [],
        [
          { id: sender, name: 'Me' },
          { id: mentioned, name: 'Bob' },
        ],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
        [],
        [{ id: 'notification-1', recipientId: mentioned, type: 'mention' }],
      ]);

      expect(await messages.send(sender, { ...payload, text })).toEqual({
        ok: true,
        message: asMessage(saved, {}, [
          { userId: mentioned, name: 'Bob' },
          { userId: sender, name: 'Me' },
        ]),
      });
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'insert',
        'insert',
        'insert',
      ]);
      expect(writes()[2].args.values).toEqual([
        { messageId: saved.id, conversationId, userId: mentioned },
        { messageId: saved.id, conversationId, userId: sender },
      ]);
      expect(writes()[3].args.values).toEqual([
        {
          recipientId: mentioned,
          type: 'mention',
          conversationId,
          messageId: saved.id,
          actorId: sender,
        },
      ]);
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        mentioned,
        {
          kind: 'created',
          type: 'mention',
          notificationId: 'notification-1',
          conversationId,
          messageId: saved.id,
          rootMessageId: null,
        },
      );
    });

    it('stores a self mention without notification or event', async () => {
      const text = `Hi ${token(sender)}`;
      const saved = authored('4', { clientId, text });
      const messages = service([
        [groupConversation],
        [],
        [{ id: sender, name: 'Me' }],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
        [],
      ]);

      expect(await messages.send(sender, { ...payload, text })).toEqual({
        ok: true,
        message: asMessage(saved, {}, [{ userId: sender, name: 'Me' }]),
      });
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'insert',
        'insert',
      ]);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it.each([
      ['an unknown id', `Hi ${token(outsider)}`, []],
      [
        'one inaccessible participant among accessible ones',
        `Hi ${token(mentioned)} and ${token(outsider)}`,
        [{ id: mentioned, name: 'Bob' }],
      ],
    ])(
      'answers invalid_payload for %s without writing',
      async (_, text, found) => {
        const messages = service([[groupConversation], [], found]);

        expect(await messages.send(sender, { ...payload, text })).toEqual({
          ok: false,
          error: 'invalid_payload',
        });
        expect(writes()).toEqual([]);
        expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
      },
    );

    it('answers read_only before validating mentions in a read-only DM', async () => {
      const messages = service([[conversation], [], []]);

      expect(
        await messages.send(sender, {
          ...payload,
          text: `Hi ${token(mentioned)}`,
        }),
      ).toEqual({ ok: false, error: 'read_only' });
      expect(writes()).toEqual([]);
      expect(queries).toHaveLength(3);
    });

    it('copies stored mentions of a saved source without re-checking access or notifying', async () => {
      const sourceText = `Original ${token(mentioned)} ${token(outsider)}`;
      const saved = authored('4', {
        clientId,
        text: sourceText,
        savedFromConversationId: sourceConversationId,
        savedFromMessageId: '7',
      });
      const messages = service([
        [selfConversation],
        [{ id: '7', text: sourceText }],
        [{ userId: mentioned, name: 'Bob' }],
        [selfConversation],
        [],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
        [],
      ]);

      expect(
        await messages.send(sender, {
          ...payload,
          text: 'ignored',
          savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        }),
      ).toEqual({
        ok: true,
        message: asMessage(saved, {}, [{ userId: mentioned, name: 'Bob' }]),
      });
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'insert',
        'insert',
      ]);
      expect(writes()[2].args.values).toEqual([
        { messageId: saved.id, conversationId, userId: mentioned },
      ]);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('saves a legacy source copy with no stored mentions and creates no mention rows', async () => {
      const sourceText = `Original ${token(outsider)}`;
      const saved = authored('4', {
        clientId,
        text: sourceText,
        savedFromConversationId: sourceConversationId,
        savedFromMessageId: '7',
      });
      const messages = service([
        [selfConversation],
        [{ id: '7', text: sourceText }],
        [],
        [selfConversation],
        [],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
      ]);

      expect(
        await messages.send(sender, {
          ...payload,
          text: 'ignored',
          savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        }),
      ).toEqual({
        ok: true,
        message: asMessage(saved),
      });
      expect(writes().map((query) => query.kind)).toEqual(['update', 'insert']);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('adds a new mention, creates its notification and emits created on edit', async () => {
      const current = authored('2', { parentId: 'm-1', text: 'Hi' });
      const text = `Hi ${token(mentioned)}`;
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text,
        editedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [],
        [{ id: mentioned, name: 'Bob' }],
        [{ lastSeq: '4' }],
        [edited],
        [],
        [],
        [{ id: 'notification-1', recipientId: mentioned, type: 'mention' }],
      ]);

      const message = await messages.edit(
        sender,
        conversationId,
        current.id,
        text,
      );

      expect(message).toEqual(
        asMessage(edited, {}, [{ userId: mentioned, name: 'Bob' }]),
      );
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'insert',
        'delete',
        'insert',
      ]);
      expect(writes()[2].args.values).toEqual([
        { messageId: current.id, conversationId, userId: mentioned },
      ]);
      expect(writes()[4].args.values).toEqual([
        {
          recipientId: mentioned,
          type: 'mention',
          conversationId,
          messageId: current.id,
          actorId: sender,
        },
      ]);
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        mentioned,
        {
          kind: 'created',
          type: 'mention',
          notificationId: 'notification-1',
          conversationId,
          messageId: current.id,
          rootMessageId: 'm-1',
        },
      );
    });

    it('removes a gone mention, deletes its notification and emits removed on edit', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: `Hi ${token(mentioned)}`,
      });
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: 'Edited',
        editedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [{ userId: mentioned }],
        [{ lastSeq: '4' }],
        [edited],
        [],
        [{ id: 'notification-1', recipientId: mentioned, type: 'mention' }],
        [{ id: mentioned, name: 'Bob' }],
      ]);

      const message = await messages.edit(
        sender,
        conversationId,
        current.id,
        'Edited',
      );

      expect(message).toEqual(asMessage(edited));
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'delete',
        'delete',
      ]);
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        mentioned,
        {
          kind: 'removed',
          type: 'mention',
          notificationId: 'notification-1',
          conversationId,
          messageId: current.id,
          rootMessageId: 'm-1',
        },
      );
    });

    it('keeps an unchanged mention without extra writes or notifications on edit', async () => {
      const text = `Hi ${token(mentioned)}`;
      const current = authored('2', { parentId: 'm-1', text });
      const newText = `Hello ${token(mentioned)}`;
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: newText,
        editedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [{ userId: mentioned }],
        [{ id: mentioned, name: 'Bob' }],
        [{ lastSeq: '4' }],
        [edited],
      ]);

      const message = await messages.edit(
        sender,
        conversationId,
        current.id,
        newText,
      );

      expect(message).toEqual(
        asMessage(edited, {}, [{ userId: mentioned, name: 'Bob' }]),
      );
      expect(writes().map((query) => query.kind)).toEqual(['update', 'update']);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('answers 400 validation_failed when an edit mentions an inaccessible user', async () => {
      const current = authored('2', { parentId: 'm-1', text: 'Hi' });
      const messages = service([[groupConversation], [current], [], []]);

      const error = await errorOf(
        messages.edit(
          sender,
          conversationId,
          current.id,
          `Hi ${token(outsider)}`,
        ),
      );

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(400);
      expect((error as HttpException).getResponse()).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'text' }],
      });
      expect(writes()).toEqual([]);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('clears mentions and their notifications on soft delete and emits removed', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: `Hi ${token(mentioned)}`,
      });
      const tombstone = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: '',
        deletedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [{ lastSeq: '4' }],
        [tombstone],
        [],
        [],
        [],
        [],
        [],
        [{ id: 'notification-1', recipientId: mentioned, type: 'mention' }],
        [{ id: mentioned, name: 'Bob' }],
      ]);

      const message = await messages.remove(sender, conversationId, current.id);

      expect(message).toEqual(asMessage(tombstone));
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'update',
        'update',
        'delete',
        'delete',
        'delete',
        'delete',
      ]);
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        mentioned,
        {
          kind: 'removed',
          type: 'mention',
          notificationId: 'notification-1',
          conversationId,
          messageId: current.id,
          rootMessageId: 'm-1',
        },
      );
    });

    it('creates stored rows on edit for a token that predates message_mentions', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: `Hi ${token(mentioned)}`,
      });
      const newText = `Hello ${token(mentioned)}`;
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: newText,
        editedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [],
        [{ id: mentioned, name: 'Bob' }],
        [{ lastSeq: '4' }],
        [edited],
        [],
        [],
        [{ id: 'notification-1', recipientId: mentioned, type: 'mention' }],
      ]);

      const message = await messages.edit(
        sender,
        conversationId,
        current.id,
        newText,
      );

      expect(message).toEqual(
        asMessage(edited, {}, [{ userId: mentioned, name: 'Bob' }]),
      );
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'insert',
        'delete',
        'insert',
      ]);
      expect(writes()[2].args.values).toEqual([
        { messageId: current.id, conversationId, userId: mentioned },
      ]);
      expect(writes()[4].args.values).toEqual([
        {
          recipientId: mentioned,
          type: 'mention',
          conversationId,
          messageId: current.id,
          actorId: sender,
        },
      ]);
    });

    it('keeps copied mentions on a saved-copy edit after the source link is cleared', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: `Hi ${token(outsider)}`,
      });
      const newText = `Hello ${token(outsider)}`;
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: newText,
        editedAt,
      });
      const messages = service([
        [selfConversation],
        [current],
        [{ userId: outsider }],
        [{ id: outsider, name: 'Outsider' }],
        [{ lastSeq: '4' }],
        [edited],
      ]);

      expect(
        await messages.edit(sender, conversationId, current.id, newText),
      ).toEqual(
        asMessage(edited, {}, [{ userId: outsider, name: 'Outsider' }]),
      );
      expect(writes().map((query) => query.kind)).toEqual(['update', 'update']);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('rejects a new inaccessible mention on a saved-copy edit', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: 'Hi',
        savedFromConversationId: sourceConversationId,
        savedFromMessageId: '7',
      });
      const messages = service([[selfConversation], [current], [], []]);

      const error = await errorOf(
        messages.edit(
          sender,
          conversationId,
          current.id,
          `Hi ${token(outsider)}`,
        ),
      );

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(400);
      expect(writes()).toEqual([]);
    });

    it('keeps a legacy saved-copy token as literal text on edit without creating a mention', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: `Hi ${token(outsider)}`,
        savedFromConversationId: sourceConversationId,
        savedFromMessageId: '7',
      });
      const newText = `Hello ${token(outsider)}`;
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: newText,
        editedAt,
      });
      const messages = service([
        [selfConversation],
        [current],
        [],
        [],
        [{ lastSeq: '4' }],
        [edited],
      ]);

      expect(
        await messages.edit(sender, conversationId, current.id, newText),
      ).toEqual(asMessage(edited));
      expect(writes().map((query) => query.kind)).toEqual(['update', 'update']);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('keeps an existing inaccessible legacy token as literal text outside self chat', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: `Hi ${token(outsider)}`,
      });
      const newText = `Hello ${token(outsider)}`;
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: newText,
        editedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [],
        [],
        [{ lastSeq: '4' }],
        [edited],
      ]);

      expect(
        await messages.edit(sender, conversationId, current.id, newText),
      ).toEqual(asMessage(edited));
      expect(writes().map((query) => query.kind)).toEqual(['update', 'update']);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('resolves an existing accessible legacy token on edit in a self chat', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: `Hi ${token(sender)}`,
      });
      const newText = `Hello ${token(sender)}`;
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: newText,
        editedAt,
      });
      const messages = service([
        [selfConversation],
        [current],
        [],
        [{ id: sender, name: 'Me' }],
        [{ lastSeq: '4' }],
        [edited],
        [],
      ]);

      expect(
        await messages.edit(sender, conversationId, current.id, newText),
      ).toEqual(asMessage(edited, {}, [{ userId: sender, name: 'Me' }]));
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'insert',
      ]);
      expect(writes()[2].args.values).toEqual([
        { messageId: current.id, conversationId, userId: sender },
      ]);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('does not emit removed to a mention recipient who lost access on edit', async () => {
      const current = authored('2', {
        parentId: 'm-1',
        text: `Hi ${token(mentioned)}`,
      });
      const edited = authored('2', {
        parentId: 'm-1',
        changeSeq: '4',
        text: 'Edited',
        editedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [{ userId: mentioned }],
        [{ lastSeq: '4' }],
        [edited],
        [],
        [{ id: 'notification-1', recipientId: mentioned, type: 'mention' }],
        [],
      ]);

      await messages.edit(sender, conversationId, current.id, 'Edited');

      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('loads current mention names in text order for history pages', async () => {
      const root = authored('2', {
        text: `Hi ${token(another)} ${token(mentioned)} ${token(another)}`,
      });
      const messages = service([
        [groupConversation],
        [root],
        [
          { messageId: root.id, userId: mentioned, name: 'Bob' },
          { messageId: root.id, userId: another, name: 'Ann' },
        ],
        [],
        [],
      ]);

      const page = await messages.findPage(sender, conversationId, {
        limit: 50,
      });

      expect(page.messages).toEqual([
        asMessage(root, {}, [
          { userId: another, name: 'Ann' },
          { userId: mentioned, name: 'Bob' },
        ]),
      ]);
    });
  });

  describe('reactions (KAN-151)', () => {
    const errorOf = (promise: Promise<unknown>) =>
      promise.catch((err: unknown) => err);

    it('adds a reaction, bumps changeSeq once and emits the shared message', async () => {
      const current = row('2');
      const updated = row('2', { changeSeq: '4' });
      const messages = service(
        [
          [conversation],
          [current],
          [{ messageId: current.id }],
          [{ lastSeq: '4' }],
          [updated],
          [],
          [],
        ],
        [{ messageId: current.id, userId: me, emoji: '👍' }],
      );

      const message = await messages.addReaction(
        me,
        conversationId,
        current.id,
        '👍',
      );

      expect(message).toEqual(
        asMessage(updated, {}, [], [{ emoji: '👍', userIds: [me] }]),
      );
      expect(writes().map((query) => query.kind)).toEqual([
        'insert',
        'update',
        'update',
      ]);
      expect(writes()[0].args.values).toEqual({
        messageId: current.id,
        conversationId,
        userId: me,
        emoji: '👍',
      });
      expect(writes()[1].args.set).toEqual({
        lastSeq: sql`${conversations.lastSeq} + 1`,
      });
      expect(writes()[2].args.set).toEqual({ changeSeq: '4' });
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('returns the live quote in the message returned by a reaction mutation', async () => {
      const target = row('1', { userId: other, text: 'Original' });
      const current = row('2', { replyToMessageId: target.id });
      const updated = row('2', { changeSeq: '4', replyToMessageId: target.id });
      const messages = service(
        [
          [conversation],
          [current],
          [{ messageId: current.id }],
          [{ lastSeq: '4' }],
          [updated],
          [target],
          [],
          [],
        ],
        [{ messageId: current.id, userId: me, emoji: '👍' }],
      );

      const message = await messages.addReaction(
        me,
        conversationId,
        current.id,
        '👍',
      );

      expect(message).toEqual(
        asMessage(
          updated,
          {},
          [],
          [{ emoji: '👍', userIds: [me] }],
          {},
          {
            id: target.id,
            userId: other,
            kind: 'user',
            text: 'Original',
            deletedAt: null,
          },
        ),
      );
    });

    it('groups reactions in palette order with userIds in query order', async () => {
      const current = row('2');
      const updated = row('2', { changeSeq: '4' });
      const messages = service(
        [
          [conversation],
          [current],
          [{ messageId: current.id }],
          [{ lastSeq: '4' }],
          [updated],
          [],
          [],
        ],
        [
          { messageId: current.id, userId: other, emoji: '❤️' },
          { messageId: current.id, userId: other, emoji: '👍' },
          { messageId: current.id, userId: me, emoji: '👍' },
        ],
      );

      const message = await messages.addReaction(
        me,
        conversationId,
        current.id,
        '👍',
      );

      expect(message.reactions).toEqual([
        { emoji: '👍', userIds: [other, me] },
        { emoji: '❤️', userIds: [other] },
      ]);
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('repeats an add idempotently without a new changeSeq', async () => {
      const current = row('2', { changeSeq: '4' });
      const messages = service(
        [[conversation], [current], [], [], []],
        [{ messageId: current.id, userId: me, emoji: '👍' }],
      );

      const message = await messages.addReaction(
        me,
        conversationId,
        current.id,
        '👍',
      );

      expect(message).toEqual(
        asMessage(current, {}, [], [{ emoji: '👍', userIds: [me] }]),
      );
      expect(writes().map((query) => query.kind)).toEqual(['insert']);
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('removes only the caller reaction and emits the updated reactions', async () => {
      const current = row('2');
      const updated = row('2', { changeSeq: '4' });
      const messages = service(
        [
          [conversation],
          [current],
          [{ messageId: current.id }],
          [{ lastSeq: '4' }],
          [updated],
          [],
          [],
        ],
        [{ messageId: current.id, userId: other, emoji: '👍' }],
      );

      const message = await messages.removeReaction(
        me,
        conversationId,
        current.id,
        '👍',
      );

      expect(message).toEqual(
        asMessage(updated, {}, [], [{ emoji: '👍', userIds: [other] }]),
      );
      expect(writes().map((query) => query.kind)).toEqual([
        'delete',
        'update',
        'update',
      ]);
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('repeats a remove idempotently without a new changeSeq', async () => {
      const current = row('2', { changeSeq: '4' });
      const messages = service([[conversation], [current], [], [], []]);

      const message = await messages.removeReaction(
        me,
        conversationId,
        current.id,
        '👍',
      );

      expect(message).toEqual(asMessage(current));
      expect(writes().map((query) => query.kind)).toEqual(['delete']);
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('broadcasts a message with reactions without personalization', async () => {
      const current = row('2');
      const updated = row('2', { changeSeq: '4' });
      const messages = service(
        [
          [conversation],
          [current],
          [{ messageId: current.id }],
          [{ lastSeq: '4' }],
          [updated],
          [],
          [],
        ],
        [{ messageId: current.id, userId: other, emoji: '👍' }],
      );

      const message = await messages.addReaction(
        me,
        conversationId,
        current.id,
        '👍',
      );

      expect(message.reactions).toEqual([{ emoji: '👍', userIds: [other] }]);
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('removing the last reaction broadcasts the message unchanged', async () => {
      const current = row('2');
      const updated = row('2', { changeSeq: '4' });
      const messages = service([
        [conversation],
        [current],
        [{ messageId: current.id }],
        [{ lastSeq: '4' }],
        [updated],
        [],
        [],
      ]);

      const message = await messages.removeReaction(
        me,
        conversationId,
        current.id,
        '👍',
      );

      expect(message.reactions).toEqual([]);
      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, undefined);
    });

    it('answers 404 for an inaccessible conversation or a missing message', async () => {
      const noAccess = service([[]]);
      expect(
        await errorOf(noAccess.addReaction(me, conversationId, 'm-2', '👍')),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);

      const missing = service([[conversation], []]);
      expect(
        await errorOf(missing.removeReaction(me, conversationId, 'm-2', '👍')),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });

    it.each(['system', 'integration'] as const)(
      'answers 409 for a live %s message without writing',
      async (kind) => {
        const messages = service([
          [conversation],
          [row('2', { kind, userId: null })],
        ]);

        const error = await errorOf(
          messages.addReaction(me, conversationId, 'm-2', '👍'),
        );

        expect((error as HttpException).getStatus()).toBe(409);
        expect((error as HttpException).getResponse()).toMatchObject({
          errorCode: 'message_not_reactable',
        });
        expect(writes()).toEqual([]);
        expect(rooms.emitUpdatedMessage).not.toHaveBeenCalled();
      },
    );

    it('answers 409 for a deleted message without writing', async () => {
      const messages = service([
        [conversation],
        [row('2', { deletedAt: new Date(), text: '' })],
      ]);

      const error = await errorOf(
        messages.removeReaction(me, conversationId, 'm-2', '👍'),
      );

      expect((error as HttpException).getStatus()).toBe(409);
      expect((error as HttpException).getResponse()).toMatchObject({
        errorCode: 'message_not_reactable',
      });
      expect(writes()).toEqual([]);
    });

    it('also sends the event to the owner room in a self chat', async () => {
      const current = row('2', { parentId: 'm-1' });
      const updated = row('2', { parentId: 'm-1', changeSeq: '4' });
      const messages = service(
        [
          [selfConversation],
          [current],
          [{ messageId: current.id }],
          [{ lastSeq: '4' }],
          [updated],
        ],
        [{ messageId: current.id, userId: me, emoji: '✅' }],
      );

      const message = await messages.addReaction(
        me,
        conversationId,
        current.id,
        '✅',
      );

      expect(rooms.emitUpdatedMessage).toHaveBeenCalledWith(message, me);
    });
  });

  describe('pins (KAN-152)', () => {
    const pinnedAt = new Date('2026-12-01T12:10:00.000Z');
    const errorOf = (promise: Promise<unknown>) =>
      promise.catch((err: unknown) => err);

    it('pins a live user message, bumps changeSeq once and emits message:pinned', async () => {
      const current = row('2');
      const updated = row('2', { changeSeq: '4' });
      const messages = service([
        [conversation],
        [conversation],
        [current],
        [],
        [{ count: 0 }],
        [{ pinnedBy: me, pinnedAt }],
        [{ lastSeq: '4' }],
        [updated],
        [],
        [],
      ]);

      const message = await messages.pin(me, conversationId, current.id);

      expect(message).toEqual(asMessage(updated));
      expect(writes().map((query) => query.kind)).toEqual([
        'insert',
        'update',
        'update',
      ]);
      expect(writes()[0].args.values).toEqual({
        messageId: current.id,
        conversationId,
        pinnedBy: me,
      });
      expect(writes()[1].args.set).toEqual({
        lastSeq: sql`${conversations.lastSeq} + 1`,
      });
      expect(writes()[2].args.set).toEqual({ changeSeq: '4' });
      expect(rooms.emitMessagePinned).toHaveBeenCalledWith({
        conversationId,
        messageId: current.id,
        pinnedBy: me,
        pinnedAt: pinnedAt.toISOString(),
      });
      expect(rooms.emitMessageUnpinned).not.toHaveBeenCalled();
    });

    it('allows pinning a live integration message', async () => {
      const current = row('2', { kind: 'integration', userId: null });
      const updated = row('2', {
        kind: 'integration',
        userId: null,
        changeSeq: '4',
      });
      const messages = service([
        [conversation],
        [conversation],
        [current],
        [],
        [{ count: 0 }],
        [{ pinnedBy: me, pinnedAt }],
        [{ lastSeq: '4' }],
        [updated],
        [],
        [],
      ]);

      const message = await messages.pin(me, conversationId, current.id);

      expect(message).toEqual(asMessage(updated));
      expect(rooms.emitMessagePinned).toHaveBeenCalledWith({
        conversationId,
        messageId: current.id,
        pinnedBy: me,
        pinnedAt: pinnedAt.toISOString(),
      });
    });

    it('repeats an existing pin idempotently with the original pinner and time', async () => {
      const current = row('2', { changeSeq: '4' });
      const messages = service([
        [conversation],
        [conversation],
        [current],
        [{ pinnedBy: other, pinnedAt }],
        [],
        [],
      ]);

      const message = await messages.pin(me, conversationId, current.id);

      expect(message).toEqual(asMessage(current));
      expect(writes()).toEqual([]);
      expect(rooms.emitMessagePinned).toHaveBeenCalledWith({
        conversationId,
        messageId: current.id,
        pinnedBy: other,
        pinnedAt: pinnedAt.toISOString(),
      });
    });

    it('answers 409 message_pin_limit when the conversation already has 100 pins', async () => {
      const current = row('2');
      const messages = service([
        [conversation],
        [conversation],
        [current],
        [],
        [{ count: 100 }],
      ]);

      const error = await errorOf(messages.pin(me, conversationId, current.id));

      expect((error as HttpException).getStatus()).toBe(409);
      expect((error as HttpException).getResponse()).toMatchObject({
        errorCode: 'message_pin_limit',
      });
      expect(writes()).toEqual([]);
      expect(rooms.emitMessagePinned).not.toHaveBeenCalled();
    });

    it('rejects pins in a self chat with 409 pins_not_supported', async () => {
      for (const call of ['findPinned', 'pin', 'unpin'] as const) {
        const messages = service(
          call === 'findPinned'
            ? [[selfConversation]]
            : [[selfConversation], [selfConversation]],
        );
        const error = await errorOf(
          call === 'findPinned'
            ? messages.findPinned(me, conversationId)
            : messages[call](me, conversationId, 'm-2'),
        );

        expect((error as HttpException).getStatus()).toBe(409);
        expect((error as HttpException).getResponse()).toMatchObject({
          errorCode: 'pins_not_supported',
        });
        expect(writes()).toEqual([]);
      }
      expect(rooms.emitMessagePinned).not.toHaveBeenCalled();
      expect(rooms.emitMessageUnpinned).not.toHaveBeenCalled();
    });

    it('answers 404 for an inaccessible conversation or a missing message', async () => {
      const noAccess = service([[]]);
      expect(
        await errorOf(noAccess.pin(me, conversationId, 'm-2')),
      ).toMatchObject({ status: 404 });

      const missing = service([[conversation], [conversation], []]);
      expect(
        await errorOf(missing.unpin(me, conversationId, 'm-2')),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });

    it.each(['pin', 'unpin'] as const)(
      'answers 404 for %s when access is lost while waiting for the lock',
      async (call) => {
        const current = row('2');
        const messages = service([[conversation], []]);

        const error = await errorOf(
          messages[call](me, conversationId, current.id),
        );

        expect((error as HttpException).getStatus()).toBe(404);
        expect(writes()).toEqual([]);
        expect(rooms.emitMessagePinned).not.toHaveBeenCalled();
        expect(rooms.emitMessageUnpinned).not.toHaveBeenCalled();
      },
    );

    it.each(['system', 'integration'] as const)(
      'refuses unpinning a %s message only when it is not pinnable',
      async (kind) => {
        const current = row('2', { kind, userId: null });
        if (kind === 'integration') {
          // Integration messages are pinnable; unpinning works normally.
          const updated = row('2', { kind, userId: null, changeSeq: '4' });
          const messages = service([
            [conversation],
            [conversation],
            [current],
            [{ messageId: current.id }],
            [{ lastSeq: '4' }],
            [updated],
            [],
            [],
          ]);
          await expect(
            messages.unpin(me, conversationId, current.id),
          ).resolves.toEqual(asMessage(updated));
          expect(rooms.emitMessageUnpinned).toHaveBeenCalledWith({
            conversationId,
            messageId: current.id,
          });
          return;
        }
        const messages = service([[conversation], [conversation], [current]]);
        const error = await errorOf(
          messages.unpin(me, conversationId, current.id),
        );
        expect((error as HttpException).getStatus()).toBe(409);
        expect((error as HttpException).getResponse()).toMatchObject({
          errorCode: 'message_not_pinnable',
        });
        expect(writes()).toEqual([]);
      },
    );

    it('refuses pinning and unpinning a deleted message', async () => {
      const deleted = row('2', { deletedAt: new Date(), text: '' });
      for (const call of ['pin', 'unpin'] as const) {
        const messages = service([[conversation], [conversation], [deleted]]);
        const error = await errorOf(
          messages[call](me, conversationId, deleted.id),
        );

        expect((error as HttpException).getStatus()).toBe(409);
        expect((error as HttpException).getResponse()).toMatchObject({
          errorCode: 'message_not_pinnable',
        });
        expect(writes()).toEqual([]);
      }
      expect(rooms.emitMessagePinned).not.toHaveBeenCalled();
      expect(rooms.emitMessageUnpinned).not.toHaveBeenCalled();
    });

    it('removes a pin, bumps changeSeq once and emits message:unpinned', async () => {
      const current = row('2');
      const updated = row('2', { changeSeq: '4' });
      const messages = service([
        [conversation],
        [conversation],
        [current],
        [{ messageId: current.id }],
        [{ lastSeq: '4' }],
        [updated],
        [],
        [],
      ]);

      const message = await messages.unpin(me, conversationId, current.id);

      expect(message).toEqual(asMessage(updated));
      expect(writes().map((query) => query.kind)).toEqual([
        'delete',
        'update',
        'update',
      ]);
      expect(rooms.emitMessageUnpinned).toHaveBeenCalledWith({
        conversationId,
        messageId: current.id,
      });
      expect(rooms.emitUpdatedMessage).not.toHaveBeenCalled();
    });

    it('repeats an absent unpin idempotently without a new changeSeq', async () => {
      const current = row('2', { changeSeq: '4' });
      const messages = service([
        [conversation],
        [conversation],
        [current],
        [],
        [],
        [],
      ]);

      const message = await messages.unpin(me, conversationId, current.id);

      expect(message).toEqual(asMessage(current));
      expect(writes().map((query) => query.kind)).toEqual(['delete']);
      expect(rooms.emitMessageUnpinned).toHaveBeenCalledWith({
        conversationId,
        messageId: current.id,
      });
    });

    it('lists pinned messages with their pin metadata', async () => {
      const current = row('2');
      const messages = service([
        [conversation],
        [{ ...current, pinnedBy: other, pinnedAt }],
        [],
        [],
      ]);

      await expect(messages.findPinned(me, conversationId)).resolves.toEqual([
        {
          message: asMessage(current),
          pinnedBy: other,
          pinnedAt: pinnedAt.toISOString(),
        },
      ]);
      expect(writes()).toEqual([]);
    });

    it('returns live quotes of pinned messages', async () => {
      const target = row('1', { userId: other, text: 'Original' });
      const current = row('2', { replyToMessageId: target.id });
      const messages = service([
        [conversation],
        [{ ...current, pinnedBy: other, pinnedAt }],
        [target],
        [],
        [],
      ]);

      await expect(messages.findPinned(me, conversationId)).resolves.toEqual([
        {
          message: asMessage(
            current,
            {},
            [],
            [],
            {},
            {
              id: target.id,
              userId: other,
              kind: 'user',
              text: 'Original',
              deletedAt: null,
            },
          ),
          pinnedBy: other,
          pinnedAt: pinnedAt.toISOString(),
        },
      ]);
      expect(writes()).toEqual([]);
    });

    it('soft delete clears a pin and emits message:unpinned after message:updated', async () => {
      const current = row('2');
      const saved = row('2', {
        changeSeq: '4',
        text: '',
        deletedAt: pinnedAt,
      });
      const messages = service([
        [conversation],
        [current],
        [{ lastSeq: '4' }],
        [saved],
        [],
        [],
        [],
        [{ messageId: current.id }],
        [],
        [],
        [],
        [],
      ]);

      await messages.remove(me, conversationId, current.id);

      expect(rooms.emitMessageUnpinned).toHaveBeenCalledWith({
        conversationId,
        messageId: current.id,
      });
      expect(rooms.emitMessagePinned).not.toHaveBeenCalled();
      const updatedOrder = rooms.emitUpdatedMessage.mock.invocationCallOrder[0];
      const unpinnedOrder =
        rooms.emitMessageUnpinned.mock.invocationCallOrder[0];
      expect(updatedOrder).toBeLessThan(unpinnedOrder);
    });
  });

  describe('thread subscriptions (KAN-158)', () => {
    const rootId = 'm-root';
    const subscriber = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const blocked = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const groupConversation = {
      id: conversationId,
      workspaceId: 'ws-1',
      kind: 'group',
      dmUserA: null,
      dmUserB: null,
      lastSeq: '3',
    };
    const errorOf = (promise: Promise<unknown>) =>
      promise.catch((err: unknown) => err);

    it('subscribes from the current conversation seq and emits the state after commit', async () => {
      const messages = service([[groupConversation], [{ id: rootId }], []]);

      const state = await messages.subscribeThread(me, conversationId, rootId);

      expect(state).toEqual({
        subscribed: true,
        lastReadSeq: '3',
        unreadCount: 0,
      });
      expect(writes().map((query) => query.kind)).toEqual(['insert']);
      expect(writes()[0].args.values).toEqual({
        conversationId,
        rootMessageId: rootId,
        userId: me,
        lastReadSeq: '3',
      });
      expect(rooms.emitThreadStateUpdated).toHaveBeenCalledExactlyOnceWith(me, {
        conversationId,
        rootMessageId: rootId,
        subscribed: true,
        lastReadSeq: '3',
        unreadCount: 0,
      });
    });

    it('keeps the read mark of an existing subscription and reports unread replies', async () => {
      const messages = service(
        [[groupConversation], [{ id: rootId }], [{ count: 2 }]],
        [],
        [[{ lastReadSeq: '1' }]],
      );

      await expect(
        messages.subscribeThread(me, conversationId, rootId),
      ).resolves.toEqual({
        subscribed: true,
        lastReadSeq: '1',
        unreadCount: 2,
      });
      expect(writes()).toEqual([]);
    });

    it('answers 404 for a non-root message or without access and writes nothing', async () => {
      const noAccess = service([[]]);
      expect(
        (
          (await errorOf(
            noAccess.subscribeThread(me, conversationId, rootId),
          )) as HttpException
        ).getStatus(),
      ).toBe(404);

      const notRoot = service([[groupConversation], []]);
      expect(
        (
          (await errorOf(
            notRoot.subscribeThread(me, conversationId, rootId),
          )) as HttpException
        ).getStatus(),
      ).toBe(404);
      expect(writes()).toEqual([]);
      expect(rooms.emitThreadStateUpdated).not.toHaveBeenCalled();
    });

    it('unsubscribes idempotently and emits the reset state', async () => {
      const messages = service([[groupConversation], [{ id: rootId }], []]);

      const state = await messages.unsubscribeThread(
        me,
        conversationId,
        rootId,
      );

      expect(state).toEqual({
        subscribed: false,
        lastReadSeq: null,
        unreadCount: 0,
      });
      expect(writes().map((query) => query.kind)).toEqual(['delete']);
      expect(rooms.emitThreadStateUpdated).toHaveBeenCalledExactlyOnceWith(me, {
        conversationId,
        rootMessageId: rootId,
        subscribed: false,
        lastReadSeq: null,
        unreadCount: 0,
      });
    });

    it('clamps mark-read to the conversation seq, never lowers the mark and reports unread', async () => {
      const messages = service(
        [[groupConversation], [{ id: rootId }], [], [{ count: 1 }]],
        [],
        [[{ lastReadSeq: '2' }]],
      );

      await expect(
        messages.markThreadRead(me, conversationId, rootId, '99'),
      ).resolves.toEqual({
        subscribed: true,
        lastReadSeq: '3',
        unreadCount: 1,
      });
      expect(writes().map((query) => query.kind)).toEqual(['update']);
      expect(writes()[0].args.set).toEqual({ lastReadSeq: '3' });
    });

    it('keeps a higher existing read mark when mark-read gets a smaller seq', async () => {
      const messages = service(
        [[groupConversation], [{ id: rootId }], [{ count: 0 }]],
        [],
        [[{ lastReadSeq: '3' }]],
      );

      await expect(
        messages.markThreadRead(me, conversationId, rootId, '1'),
      ).resolves.toEqual({
        subscribed: true,
        lastReadSeq: '3',
        unreadCount: 0,
      });
      expect(writes()).toEqual([]);
    });

    it('answers not subscribed for mark-read without a subscription and creates none', async () => {
      const messages = service([[groupConversation], [{ id: rootId }]]);

      await expect(
        messages.markThreadRead(me, conversationId, rootId, '2'),
      ).resolves.toEqual({
        subscribed: false,
        lastReadSeq: null,
        unreadCount: 0,
      });
      expect(writes()).toEqual([]);
      expect(rooms.emitThreadStateUpdated).toHaveBeenCalledExactlyOnceWith(me, {
        conversationId,
        rootMessageId: rootId,
        subscribed: false,
        lastReadSeq: null,
        unreadCount: 0,
      });
    });

    it('fills viewer thread fields for root messages in history', async () => {
      const root = row('2');
      const messages = service(
        [[conversation], [root], [], []],
        [],
        [[{ rootMessageId: root.id, lastReadSeq: '1', unreadCount: 2 }]],
      );

      await expect(
        messages.findPage(me, conversationId, { limit: 50 }),
      ).resolves.toEqual({
        messages: [
          asMessage(root, {}, [], [], { subscribed: true, unreadCount: 2 }),
        ],
        hasMore: false,
        lastChangeSeq: '3',
      });
    });

    it('notifies accessible subscribers except the author and mentioned ones, and updates their state', async () => {
      const parent = row('1');
      const reply = row('5', {
        clientId,
        parentId: parent.id,
        text: 'Reply',
      });
      const messages = service(
        [
          [groupConversation],
          [],
          [{ id: parent.id }],
          [{ lastSeq: '5', lastMessageAt: createdAt }],
          [reply],
          [{ id: subscriber }],
          [{ id: 'notification-reply', recipientId: subscriber }],
        ],
        [],
        [
          [
            { userId: subscriber, lastReadSeq: '1', unreadCount: 1 },
            { userId: blocked, lastReadSeq: '1', unreadCount: 1 },
            { userId: me, lastReadSeq: '1', unreadCount: 1 },
          ],
        ],
      );

      await expect(
        messages.send(me, { ...payload, text: 'Reply', parentId: parent.id }),
      ).resolves.toEqual({ ok: true, message: asMessage(reply) });

      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'insert',
        'insert',
      ]);
      expect(writes()[2].args.values).toEqual([
        {
          recipientId: subscriber,
          type: 'thread_reply',
          conversationId,
          messageId: reply.id,
          actorId: me,
        },
      ]);
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        subscriber,
        {
          kind: 'created',
          type: 'thread_reply',
          notificationId: 'notification-reply',
          conversationId,
          messageId: reply.id,
          rootMessageId: parent.id,
        },
      );
      expect(rooms.emitThreadStateUpdated).toHaveBeenCalledExactlyOnceWith(
        subscriber,
        {
          conversationId,
          rootMessageId: parent.id,
          subscribed: true,
          lastReadSeq: '1',
          unreadCount: 1,
        },
      );
    });

    it('does not create a thread_reply duplicate for a mentioned subscriber, but keeps mention root and state', async () => {
      const parent = row('1');
      const token = `<@${subscriber}>`;
      const reply = row('5', {
        clientId,
        parentId: parent.id,
        text: `Hi ${token}`,
      });
      const messages = service(
        [
          [groupConversation],
          [],
          [{ id: parent.id }],
          [{ id: subscriber, name: 'Bob' }],
          [{ lastSeq: '5', lastMessageAt: createdAt }],
          [reply],
          [],
          [{ id: 'notification-mention', recipientId: subscriber }],
          [{ id: subscriber }],
        ],
        [],
        [[{ userId: subscriber, lastReadSeq: '1', unreadCount: 1 }]],
      );

      await expect(
        messages.send(me, {
          ...payload,
          text: `Hi ${token}`,
          parentId: parent.id,
        }),
      ).resolves.toEqual({
        ok: true,
        message: asMessage(reply, {}, [{ userId: subscriber, name: 'Bob' }]),
      });

      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'insert',
        'insert',
        'insert',
      ]);
      expect(writes()[2].args.values).toEqual([
        { messageId: reply.id, conversationId, userId: subscriber },
      ]);
      expect(writes()[3].args.values).toEqual([
        {
          recipientId: subscriber,
          type: 'mention',
          conversationId,
          messageId: reply.id,
          actorId: me,
        },
      ]);
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        subscriber,
        {
          kind: 'created',
          type: 'mention',
          notificationId: 'notification-mention',
          conversationId,
          messageId: reply.id,
          rootMessageId: parent.id,
        },
      );
    });
  });

  describe('replies (KAN-168)', () => {
    const groupConversation = {
      id: conversationId,
      workspaceId: 'ws-1',
      kind: 'group',
      dmUserA: null,
      dmUserB: null,
      lastSeq: '3',
    };
    const target = row('1', { userId: other, text: 'Original' });
    const targetQuote = {
      id: target.id,
      userId: other,
      kind: 'user',
      text: 'Original',
      deletedAt: null,
    };

    it('answers invalid_payload when the quoted target is not a live message', async () => {
      const messages = service([[groupConversation], [], []]);

      expect(
        await messages.send(me, { ...payload, replyToMessageId: '42' }),
      ).toEqual({ ok: false, error: 'invalid_payload' });
      expect(writes()).toEqual([]);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('saves the quote, returns its live target and creates a reply notification', async () => {
      const saved = row('4', {
        clientId,
        text: 'Answer',
        replyToMessageId: target.id,
      });
      const messages = service([
        [groupConversation],
        [],
        [target],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
        [{ id: other, name: 'Bob' }],
        [{ id: 'notification-reply', recipientId: other }],
      ]);

      const ack = await messages.send(me, {
        ...payload,
        text: 'Answer',
        replyToMessageId: target.id,
      });

      expect(ack).toEqual({
        ok: true,
        message: asMessage(saved, {}, [], [], {}, targetQuote),
      });
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'insert',
        'insert',
      ]);
      expect(writes()[1].args.values).toMatchObject({
        replyToMessageId: target.id,
      });
      expect(writes()[2].args.values).toEqual({
        recipientId: other,
        type: 'reply',
        conversationId,
        messageId: saved.id,
        actorId: me,
      });
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        other,
        {
          kind: 'created',
          type: 'reply',
          notificationId: 'notification-reply',
          conversationId,
          messageId: saved.id,
          rootMessageId: null,
        },
      );
    });

    it('returns the live quote in a self chat and never creates a reply notification', async () => {
      const target = row('1', { userId: me, text: 'Mine' });
      const saved = row('4', {
        clientId,
        text: 'Answer to myself',
        replyToMessageId: target.id,
      });
      const messages = service([
        [selfConversation],
        [],
        [target],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
      ]);

      const ack = await messages.sendWithKind(me, {
        ...payload,
        text: 'Answer to myself',
        replyToMessageId: target.id,
      });

      expect(ack).toEqual({
        ok: true,
        message: asMessage(
          saved,
          {},
          [],
          [],
          {},
          {
            id: target.id,
            userId: me,
            kind: 'user',
            text: 'Mine',
            deletedAt: null,
          },
        ),
        conversationKind: 'self',
      });
      expect(writes().map((query) => query.kind)).toEqual(['update', 'insert']);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('keeps a quote on a saved copy in the self chat without notifying', async () => {
      const target = row('1', { userId: me, text: 'Mine' });
      const saved = row('4', {
        clientId,
        text: 'Original',
        savedFromConversationId: sourceConversationId,
        savedFromMessageId: '7',
        replyToMessageId: target.id,
      });
      const messages = service([
        [selfConversation],
        [{ id: '7', text: 'Original' }],
        [],
        [selfConversation],
        [],
        [target],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
      ]);

      const ack = await messages.send(me, {
        ...payload,
        text: 'ignored',
        savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        replyToMessageId: target.id,
      });

      expect(ack).toEqual({
        ok: true,
        message: {
          ...asMessage(
            saved,
            {},
            [],
            [],
            {},
            {
              id: target.id,
              userId: me,
              kind: 'user',
              text: 'Mine',
              deletedAt: null,
            },
          ),
        },
      });
      expect(writes().map((query) => query.kind)).toEqual(['update', 'insert']);
      expect(writes()[1].args.values).toMatchObject({
        text: 'Original',
        replyToMessageId: target.id,
      });
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('answers invalid_payload for a missing quote before read_only in a read-only DM', async () => {
      const messages = service([[conversation], [], []]);

      expect(
        await messages.send(me, {
          ...payload,
          text: 'Hi',
          replyToMessageId: '999',
        }),
      ).toEqual({ ok: false, error: 'invalid_payload' });
      expect(writes()).toEqual([]);
      expect(queries).toHaveLength(3);
    });

    it('answers read_only for a valid quote in a read-only DM', async () => {
      const messages = service([[conversation], [], [target], []]);

      expect(
        await messages.send(me, {
          ...payload,
          text: 'Hi',
          replyToMessageId: target.id,
        }),
      ).toEqual({ ok: false, error: 'read_only' });
      expect(writes()).toEqual([]);
      expect(queries).toHaveLength(4);
    });

    it('creates only the mention notification when the quoted author is also mentioned', async () => {
      const mentioned = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const mentionedTarget = row('1', {
        userId: mentioned,
        text: 'Original',
      });
      const text = `Hi <@${mentioned}>`;
      const saved = row('4', {
        clientId,
        text,
        replyToMessageId: mentionedTarget.id,
      });
      const messages = service([
        [groupConversation],
        [],
        [mentionedTarget],
        [{ id: mentioned, name: 'Bob' }],
        [{ lastSeq: '4', lastMessageAt: createdAt }],
        [saved],
        [],
        [{ id: 'notification-mention', recipientId: mentioned }],
      ]);

      expect(
        await messages.send(me, {
          ...payload,
          text,
          replyToMessageId: mentionedTarget.id,
        }),
      ).toEqual({
        ok: true,
        message: asMessage(
          saved,
          {},
          [{ userId: mentioned, name: 'Bob' }],
          [],
          {},
          {
            id: mentionedTarget.id,
            userId: mentioned,
            kind: 'user',
            text: 'Original',
            deletedAt: null,
          },
        ),
      });
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'insert',
        'insert',
        'insert',
      ]);
      expect(writes()[3].args.values).toEqual([
        {
          recipientId: mentioned,
          type: 'mention',
          conversationId,
          messageId: saved.id,
          actorId: me,
        },
      ]);
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        mentioned,
        {
          kind: 'created',
          type: 'mention',
          notificationId: 'notification-mention',
          conversationId,
          messageId: saved.id,
          rootMessageId: null,
        },
      );
    });

    it('replaces reply and thread_reply notifications with mention when an edit adds mentions', async () => {
      const mentioned = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const subscriber = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      const current = row('2', {
        userId: me,
        parentId: 'm-1',
        text: 'Hi',
      });
      const text = `Hi <@${mentioned}> and <@${subscriber}>`;
      const edited = row('2', {
        userId: me,
        parentId: 'm-1',
        changeSeq: '4',
        text,
        editedAt: createdAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [],
        [
          { id: mentioned, name: 'Bob' },
          { id: subscriber, name: 'Ann' },
        ],
        [{ lastSeq: '4' }],
        [edited],
        [],
        [
          { id: 'notification-reply', recipientId: mentioned, type: 'reply' },
          {
            id: 'notification-thread',
            recipientId: subscriber,
            type: 'thread_reply',
          },
        ],
        [
          { id: 'notification-mention-1', recipientId: mentioned },
          { id: 'notification-mention-2', recipientId: subscriber },
        ],
      ]);

      const message = await messages.edit(me, conversationId, current.id, text);

      expect(message).toEqual(
        asMessage(edited, {}, [
          { userId: mentioned, name: 'Bob' },
          { userId: subscriber, name: 'Ann' },
        ]),
      );
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'insert',
        'delete',
        'insert',
      ]);
      expect(writes()[3].args.where).toBeDefined();
      expect(rooms.emitNotificationChanged.mock.calls).toEqual([
        [
          mentioned,
          {
            kind: 'removed',
            type: 'reply',
            notificationId: 'notification-reply',
            conversationId,
            messageId: current.id,
            rootMessageId: 'm-1',
          },
        ],
        [
          subscriber,
          {
            kind: 'removed',
            type: 'thread_reply',
            notificationId: 'notification-thread',
            conversationId,
            messageId: current.id,
            rootMessageId: 'm-1',
          },
        ],
        [
          mentioned,
          {
            kind: 'created',
            type: 'mention',
            notificationId: 'notification-mention-1',
            conversationId,
            messageId: current.id,
            rootMessageId: 'm-1',
          },
        ],
        [
          subscriber,
          {
            kind: 'created',
            type: 'mention',
            notificationId: 'notification-mention-2',
            conversationId,
            messageId: current.id,
            rootMessageId: 'm-1',
          },
        ],
      ]);
    });

    it('loads live and tombstone quotes for history pages', async () => {
      const deletedAt = new Date('2026-12-01T12:40:00Z');
      const quotedDeleted = row('2', { replyToMessageId: 'm-4' });
      const quotedLive = row('3', { replyToMessageId: 'm-5' });
      const messages = service([
        [conversation],
        [quotedLive, quotedDeleted, target],
        [
          {
            id: 'm-4',
            userId: other,
            kind: 'user',
            text: '',
            deletedAt,
          },
          {
            id: 'm-5',
            userId: null,
            kind: 'integration',
            text: 'GitHub edited',
            deletedAt: null,
          },
        ],
        [],
        [],
      ]);

      await expect(
        messages.findPage(me, conversationId, { limit: 50 }),
      ).resolves.toEqual({
        messages: [
          asMessage(target),
          asMessage(
            quotedDeleted,
            {},
            [],
            [],
            {},
            {
              id: 'm-4',
              userId: other,
              kind: 'user',
              text: '',
              deletedAt: deletedAt.toISOString(),
            },
          ),
          asMessage(
            quotedLive,
            {},
            [],
            [],
            {},
            {
              id: 'm-5',
              userId: null,
              kind: 'integration',
              text: 'GitHub edited',
              deletedAt: null,
            },
          ),
        ],
        hasMore: false,
        lastChangeSeq: '3',
      });
    });

    it('clears its reply notification on soft delete and emits removed', async () => {
      const deletedAt = new Date('2026-12-01T12:40:00Z');
      const current = row('2', { replyToMessageId: target.id });
      const deleted = row('2', {
        replyToMessageId: target.id,
        changeSeq: '4',
        text: '',
        deletedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [{ lastSeq: '4' }],
        [deleted],
        [],
        [],
        [],
        [],
        [],
        [{ id: 'notification-reply', recipientId: other, type: 'reply' }],
        [{ id: other, name: 'Bob' }],
        [target],
        [],
        [],
      ]);

      await expect(
        messages.remove(me, conversationId, current.id),
      ).resolves.toEqual(asMessage(deleted, {}, [], [], {}, targetQuote));
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'update',
        'update',
        'delete',
        'delete',
        'delete',
        'delete',
      ]);
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        other,
        {
          kind: 'removed',
          type: 'reply',
          notificationId: 'notification-reply',
          conversationId,
          messageId: current.id,
          rootMessageId: null,
        },
      );
    });

    it('does not emit removed for a reply recipient without access on soft delete', async () => {
      const deletedAt = new Date('2026-12-01T12:40:00Z');
      const current = row('2', { replyToMessageId: target.id });
      const deleted = row('2', {
        replyToMessageId: target.id,
        changeSeq: '4',
        text: '',
        deletedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [{ lastSeq: '4' }],
        [deleted],
        [],
        [],
        [],
        [],
        [],
        [{ id: 'notification-reply', recipientId: other, type: 'reply' }],
        [],
        [target],
        [],
        [],
      ]);

      await expect(
        messages.remove(me, conversationId, current.id),
      ).resolves.toEqual(asMessage(deleted, {}, [], [], {}, targetQuote));
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'update',
        'update',
        'update',
        'delete',
        'delete',
        'delete',
        'delete',
      ]);
      expect(rooms.emitNotificationChanged).not.toHaveBeenCalled();
    });

    it('clears a reply notification by message_id even when the quote link was cleared', async () => {
      const deletedAt = new Date('2026-12-01T12:40:00Z');
      const current = row('2', { text: 'Answer', replyToMessageId: null });
      const deleted = row('2', {
        changeSeq: '4',
        text: '',
        deletedAt,
      });
      const messages = service([
        [groupConversation],
        [current],
        [{ lastSeq: '4' }],
        [deleted],
        [],
        [],
        [],
        [],
        [],
        [{ id: 'notification-reply', recipientId: other, type: 'reply' }],
        [{ id: other, name: 'Bob' }],
        [],
        [],
      ]);

      await expect(
        messages.remove(me, conversationId, current.id),
      ).resolves.toEqual(asMessage(deleted));
      expect(rooms.emitNotificationChanged).toHaveBeenCalledExactlyOnceWith(
        other,
        {
          kind: 'removed',
          type: 'reply',
          notificationId: 'notification-reply',
          conversationId,
          messageId: current.id,
          rootMessageId: null,
        },
      );
    });
  });
});
