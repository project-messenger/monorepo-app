import { HttpException } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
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
  const sourceConversation = {
    id: sourceConversationId,
    workspaceId: 'ws-1',
    kind: 'dm',
    dmUserA: other,
    dmUserB: me,
    lastSeq: '7',
  };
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
    savedFromConversationId: null as string | null,
    savedFromMessageId: null as string | null,
    createdAt,
    ...overrides,
  });
  const asMessage = (r: ReturnType<typeof row>) => ({
    id: r.id,
    conversationId: r.conversationId,
    seq: r.seq,
    changeSeq: r.changeSeq,
    clientId: r.clientId,
    kind: r.kind,
    userId: r.userId,
    text: r.text,
    savedFrom:
      r.savedFromConversationId !== null && r.savedFromMessageId !== null
        ? {
            conversationId: r.savedFromConversationId,
            messageId: r.savedFromMessageId,
          }
        : null,
    createdAt: r.createdAt.toISOString(),
  });

  let queries: FakeQuery[];
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    return new MessagesService(fake.db);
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
      const messages = service([[conversation], [saved]]);

      expect(await messages.send(me, payload)).toEqual({
        ok: true,
        message: asMessage(saved),
      });
      expect(writes()).toEqual([]);
    });

    it('refuses a clientId already used in another conversation', async () => {
      const saved = row('2', { clientId, conversationId: 'c-2' });
      const messages = service([[conversation], [saved]]);

      expect(await messages.send(me, payload)).toEqual({
        ok: false,
        error: 'invalid_payload',
      });
      expect(writes()).toEqual([]);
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
      });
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
        [sourceConversation],
        [{ id: '7', text: 'Original text' }],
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
      // The fallback locks the target before reading the retry: a first send
      // already holding it must commit before this lookup.
      expect(queries[2].args.for).toBe('update');
    });

    it('answers not_found when the source message is not in that conversation', async () => {
      const messages = service([
        [selfConversation],
        [sourceConversation],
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
      expect(queries[3].args.for).toBe('update');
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
        [sourceConversation],
        [],
        [selfConversation],
        [saved],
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
        const fake = fakeDatabase(answers);
        Object.assign(fake.db, { transaction: () => Promise.reject(err) });
        return new MessagesService(fake.db);
      }

      it('returns the message saved by the other try', async () => {
        const saved = row('4', { clientId });
        const messages = racing(
          [[saved], [{ kind: 'dm' }], [saved], [{ kind: 'dm' }]],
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
        const messages = racing([[saved], [{ kind: 'dm' }]], uniqueViolation());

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
      const fake = fakeDatabase([
        [conversation],
        [],
        [{ userId: other }],
        [{ lastSeq: '4' }],
        [saved],
      ]);
      const transaction = fake.db.transaction.bind(fake.db);
      let attempts = 0;
      Object.assign(fake.db, {
        transaction: (...args: Parameters<typeof transaction>) => {
          attempts += 1;
          if (attempts === 1) return Promise.reject(deadlock);
          return transaction(...args);
        },
      });
      const messages = new MessagesService(fake.db);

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
      const messages = new MessagesService(fake.db);

      expect(
        await messages.send(me, {
          ...payload,
          savedFrom: { conversationId: sourceConversationId, messageId: '7' },
        }),
      ).toEqual({ ok: false, error: 'not_found' });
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

    it('gives the changes and the counter read with them', async () => {
      const messages = service([[conversation], [row('2'), row('3')]]);

      expect(await messages.sync(me, request)).toEqual({
        ok: true,
        messages: [asMessage(row('2')), asMessage(row('3'))],
        hasMore: false,
        lastChangeSeq: '3',
      });
    });

    it('gives one page and says there is more', async () => {
      const rows = Array.from({ length: SYNC_PAGE_SIZE + 1 }, (_, i) =>
        row(String(i + 2)),
      );
      const messages = service([[conversation], rows]);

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
      const messages = new MessagesService(fake.db);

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
        createdAt,
      });
      expect(insert.args.values).toHaveProperty('clientId');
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

    it('gives the latest messages oldest first and says there are older ones', async () => {
      // The query gives the newest first, one more than the limit.
      const messages = service([
        [conversation],
        [row('3'), row('2'), row('1')],
      ]);

      expect(await messages.findPage(me, conversationId, { limit: 2 })).toEqual(
        {
          messages: [asMessage(row('2')), asMessage(row('3'))],
          hasMore: true,
          lastChangeSeq: '3',
        },
      );
    });

    it('says there is nothing older on the last page', async () => {
      const messages = service([[conversation], [row('1')]]);

      expect(
        await messages.findPage(me, conversationId, {
          limit: 2,
          beforeSeq: '2',
        }),
      ).toMatchObject({ hasMore: false, messages: [asMessage(row('1'))] });
    });
  });
});
