import {
  SendMessagePayloadSchema,
  SeqSchema,
  SyncMessagesPayloadSchema,
} from '@app/shared';
import {
  CreateGroupRequestSchema,
  MessageHistoryQuerySchema,
  UpdateGroupRequestSchema,
} from './conversations.schema.js';

// The payload schemas of the socket events live in @app/shared, which has no
// test runner: they are checked here, where the gateway uses them.
const conversationId = '2B0C9F3E-6A52-4A8E-9A43-2C1B0F8F7D11';
const clientId = '8c7e5a1d-3f2b-4c6d-9e8f-1a2b3c4d5e6f';

describe('SeqSchema', () => {
  it.each(['0', '1', '9223372036854775807'])('takes %s', (value) => {
    expect(SeqSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    ['a negative number', '-1'],
    ['a leading zero', '01'],
    ['a fraction', '1.5'],
    ['a number', 1],
    ['more than a bigint', '9223372036854775808'],
    ['20 digits', '10000000000000000000'],
    ['a huge string of digits', '1'.repeat(100000)],
  ])('refuses %s', (_, value) => {
    expect(SeqSchema.safeParse(value).success).toBe(false);
  });
});

describe('SendMessagePayloadSchema', () => {
  it('trims the text and lower-cases the ids', () => {
    expect(
      SendMessagePayloadSchema.parse({
        conversationId,
        clientId,
        text: ' Hi ',
      }),
    ).toEqual({
      conversationId: conversationId.toLowerCase(),
      clientId,
      text: 'Hi',
    });
  });

  it.each([
    ['spaces only', '   '],
    ['more than 4000 characters', 'a'.repeat(4001)],
    ['a NUL character', 'a\u0000b'],
  ])('refuses a text of %s', (_, text) => {
    expect(
      SendMessagePayloadSchema.safeParse({ conversationId, clientId, text })
        .success,
    ).toBe(false);
  });

  it('takes a text of exactly 4000 characters', () => {
    expect(
      SendMessagePayloadSchema.safeParse({
        conversationId,
        clientId,
        text: 'a'.repeat(4000),
      }).success,
    ).toBe(true);
  });

  it('refuses a clientId that is not a UUID', () => {
    expect(
      SendMessagePayloadSchema.safeParse({
        conversationId,
        clientId: 'tmp-1',
        text: 'Hi',
      }).success,
    ).toBe(false);
  });

  it('takes a savedFrom pair, lower-casing the conversation id', () => {
    expect(
      SendMessagePayloadSchema.parse({
        conversationId,
        clientId,
        text: 'Hi',
        savedFrom: { conversationId, messageId: '42' },
      }).savedFrom,
    ).toEqual({
      conversationId: conversationId.toLowerCase(),
      messageId: '42',
    });
  });

  it.each([
    ['a missing messageId', { conversationId }],
    ['a missing conversationId', { messageId: '42' }],
    ['a non-numeric messageId', { conversationId, messageId: 'm-42' }],
    ['zero as messageId', { conversationId, messageId: '0' }],
    [
      'a messageId above bigint',
      { conversationId, messageId: '9223372036854775808' },
    ],
    ['a huge messageId', { conversationId, messageId: '1'.repeat(100000) }],
  ])('refuses savedFrom with %s', (_, savedFrom) => {
    expect(
      SendMessagePayloadSchema.safeParse({
        conversationId,
        clientId,
        text: 'Hi',
        savedFrom,
      }).success,
    ).toBe(false);
  });
});

describe('SyncMessagesPayloadSchema', () => {
  it('takes null to sync from the start', () => {
    expect(
      SyncMessagesPayloadSchema.parse({ conversationId, afterChangeSeq: null }),
    ).toEqual({
      conversationId: conversationId.toLowerCase(),
      afterChangeSeq: null,
    });
  });

  it('requires afterChangeSeq: a missing one is a client bug', () => {
    expect(
      SyncMessagesPayloadSchema.safeParse({ conversationId }).success,
    ).toBe(false);
  });
});

describe('CreateGroupRequestSchema', () => {
  it('accepts an omitted or empty name and trims a given one', () => {
    expect(
      CreateGroupRequestSchema.parse({ participantIds: [conversationId] }),
    ).toEqual({ participantIds: [conversationId.toLowerCase()] });
    expect(
      CreateGroupRequestSchema.parse({
        name: '   ',
        participantIds: [conversationId],
      }).name,
    ).toBe('');
    expect(
      CreateGroupRequestSchema.parse({
        name: '  Team  ',
        participantIds: [conversationId],
      }).name,
    ).toBe('Team');
  });

  it('refuses a name longer than 100 after trim or with NUL', () => {
    for (const name of ['a'.repeat(101), 'a\u0000b']) {
      expect(
        CreateGroupRequestSchema.safeParse({
          name,
          participantIds: [conversationId],
        }).success,
      ).toBe(false);
    }
  });

  it('accepts no or omitted participants: a group of one is allowed', () => {
    expect(CreateGroupRequestSchema.parse({})).toEqual({ participantIds: [] });
    expect(CreateGroupRequestSchema.parse({ participantIds: [] })).toEqual({
      participantIds: [],
    });
  });

  it('accepts up to 99 other participants without repeats', () => {
    expect(
      CreateGroupRequestSchema.safeParse({
        participantIds: [conversationId, conversationId.toUpperCase()],
      }).success,
    ).toBe(false);
    expect(
      CreateGroupRequestSchema.safeParse({
        participantIds: Array.from({ length: 100 }, () => crypto.randomUUID()),
      }).success,
    ).toBe(false);
    expect(
      CreateGroupRequestSchema.safeParse({
        participantIds: Array.from({ length: 99 }, () => crypto.randomUUID()),
      }).success,
    ).toBe(true);
  });
});

describe('UpdateGroupRequestSchema', () => {
  it('requires a name, accepts null and refuses a name longer than 100', () => {
    expect(UpdateGroupRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateGroupRequestSchema.parse({ name: null })).toEqual({
      name: null,
    });
    expect(
      UpdateGroupRequestSchema.safeParse({ name: 'a'.repeat(101) }).success,
    ).toBe(false);
  });
});

describe('MessageHistoryQuerySchema', () => {
  it('gives 50 messages by default', () => {
    expect(MessageHistoryQuerySchema.parse({})).toEqual({ limit: 50 });
  });

  it('reads the limit from the query string', () => {
    expect(
      MessageHistoryQuerySchema.parse({ limit: '100', beforeSeq: '7' }),
    ).toEqual({ limit: 100, beforeSeq: '7' });
  });

  it.each(['0', '101', '1.5', 'ten'])('refuses the limit %s', (limit) => {
    expect(MessageHistoryQuerySchema.safeParse({ limit }).success).toBe(false);
  });
});
