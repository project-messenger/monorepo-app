import {
  MESSAGE_REACTION_EMOJIS,
  MessagePinnedPayloadSchema,
  MessageReactionSchema,
  MessageSchema,
  MessageUnpinnedPayloadSchema,
  ReplyToSchema,
  SendMessagePayloadSchema,
  SeqSchema,
  SyncMessagesPayloadSchema,
} from '@app/shared';
import {
  CreateGroupRequestSchema,
  EditMessageRequestSchema,
  MessageHistoryQuerySchema,
  MessageReactionRequestSchema,
  PinnedMessageSchema,
  UpdateGroupRequestSchema,
} from './conversations.schema.js';

// The payload schemas of the socket events live in @app/shared, which has no
// test runner: they are checked here, where the gateway uses them.
const conversationId = '2B0C9F3E-6A52-4A8E-9A43-2C1B0F8F7D11';
const clientId = '8c7e5a1d-3f2b-4c6d-9e8f-1a2b3c4d5e6f';
// Markdown markup and a mention count toward the 4000-character limit
// (docs/message-formatting.md).
const mention = '<@00000000-0000-4000-8000-000000000001>';
const markup = `**жирный** *курсив* \`код\` [ссылка](https://example.test) ${mention} `;
const textAtLimit = `${markup}${'a'.repeat(4000 - markup.length)}`;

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

  it('counts Markdown markup and mention tokens toward the 4000-character limit', () => {
    expect(textAtLimit).toHaveLength(4000);
    expect(
      SendMessagePayloadSchema.safeParse({
        conversationId,
        clientId,
        text: textAtLimit,
      }).success,
    ).toBe(true);
    expect(
      SendMessagePayloadSchema.safeParse({
        conversationId,
        clientId,
        text: `${textAtLimit}a`,
      }).success,
    ).toBe(false);
  });

  it('keeps Markdown markup after trimming outer spaces', () => {
    expect(
      SendMessagePayloadSchema.parse({
        conversationId,
        clientId,
        text: `  **жирный** ${mention}  `,
      }).text,
    ).toBe(`**жирный** ${mention}`);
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

  it('takes an optional parentId as a positive bigint string', () => {
    expect(
      SendMessagePayloadSchema.parse({
        conversationId,
        clientId,
        text: 'Hi',
        parentId: '42',
      }).parentId,
    ).toBe('42');
  });

  it.each([
    ['null', null],
    ['a missing value in another type', 42],
    ['zero', '0'],
    ['a negative number', '-1'],
    ['a non-numeric id', 'm-42'],
    ['an id above bigint', '9223372036854775808'],
    ['a huge id', '1'.repeat(100000)],
  ])('refuses parentId with %s', (_, parentId) => {
    expect(
      SendMessagePayloadSchema.safeParse({
        conversationId,
        clientId,
        text: 'Hi',
        parentId,
      }).success,
    ).toBe(false);
  });

  it('takes an optional replyToMessageId independently of parentId', () => {
    expect(
      SendMessagePayloadSchema.parse({
        conversationId,
        clientId,
        text: 'Hi',
        parentId: '42',
        replyToMessageId: '43',
      }),
    ).toMatchObject({ parentId: '42', replyToMessageId: '43' });
  });

  it.each([
    ['null', null],
    ['a missing value in another type', 42],
    ['zero', '0'],
    ['a negative number', '-1'],
    ['a non-numeric id', 'm-42'],
    ['an id above bigint', '9223372036854775808'],
    ['a huge id', '1'.repeat(100000)],
  ])('refuses replyToMessageId with %s', (_, replyToMessageId) => {
    expect(
      SendMessagePayloadSchema.safeParse({
        conversationId,
        clientId,
        text: 'Hi',
        replyToMessageId,
      }).success,
    ).toBe(false);
  });
});

describe('EditMessageRequestSchema', () => {
  it('trims markup and accepts exactly 4000 characters including markup and a mention', () => {
    expect(
      EditMessageRequestSchema.parse({ text: `  **жирный** ${mention}  ` }),
    ).toEqual({ text: `**жирный** ${mention}` });
    expect(
      EditMessageRequestSchema.safeParse({ text: textAtLimit }).success,
    ).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['spaces only', '   '],
    ['more than 4000 characters with markup', `${textAtLimit}a`],
    ['a NUL character', '**a**\u0000b'],
  ])('refuses %s', (_, text) => {
    expect(EditMessageRequestSchema.safeParse({ text }).success).toBe(false);
  });
});

describe('MessageReactionRequestSchema', () => {
  it.each(MESSAGE_REACTION_EMOJIS)('accepts palette emoji %s', (emoji) => {
    expect(MessageReactionRequestSchema.parse({ emoji })).toEqual({ emoji });
  });

  it.each(['🔥', '👍🏽', 'like', '', 1])(
    'refuses an emoji outside the fixed palette: %s',
    (emoji) => {
      expect(MessageReactionRequestSchema.safeParse({ emoji }).success).toBe(
        false,
      );
    },
  );

  it('requires the emoji field', () => {
    expect(MessageReactionRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('MessageReactionSchema', () => {
  const userId = conversationId.toLowerCase();

  it('accepts a reaction with a non-empty ordered list of user ids', () => {
    expect(
      MessageReactionSchema.parse({
        emoji: MESSAGE_REACTION_EMOJIS[0],
        userIds: [userId],
      }),
    ).toEqual({
      emoji: MESSAGE_REACTION_EMOJIS[0],
      userIds: [userId],
    });
  });

  it.each([
    ['no users', []],
    ['a repeated user', [userId, userId]],
    ['a non-uuid user', ['user-1']],
  ])('refuses %s in userIds', (_, userIds) => {
    expect(
      MessageReactionSchema.safeParse({
        emoji: MESSAGE_REACTION_EMOJIS[0],
        userIds,
      }).success,
    ).toBe(false);
  });

  it('normalizes an upper-case user id to lower case', () => {
    expect(
      MessageReactionSchema.parse({
        emoji: MESSAGE_REACTION_EMOJIS[0],
        userIds: [userId.toUpperCase()],
      }),
    ).toEqual({
      emoji: MESSAGE_REACTION_EMOJIS[0],
      userIds: [userId],
    });
  });

  it('refuses an emoji outside the fixed palette', () => {
    expect(
      MessageReactionSchema.safeParse({
        emoji: '🔥',
        userIds: [userId],
      }).success,
    ).toBe(false);
  });
});

describe('PinnedMessageSchema', () => {
  const pinned = {
    message: {
      id: '1',
      conversationId: conversationId.toLowerCase(),
      seq: '1',
      changeSeq: '1',
      clientId,
      kind: 'user',
      userId: conversationId.toLowerCase(),
      text: 'Hi',
      mentions: [],
      reactions: [],
      savedFrom: null,
      editedAt: null,
      deletedAt: null,
      parentId: null,
      replyToMessageId: null,
      replyTo: null,
      replyCount: 0,
      lastReplyAt: null,
      replyParticipantIds: [],
      threadSubscribed: false,
      threadUnreadCount: 0,
      createdAt: '2026-12-01T12:00:00.000Z',
    },
    pinnedBy: conversationId.toLowerCase(),
    pinnedAt: '2026-12-01T12:10:00.000Z',
  };

  it('accepts a message with the current pin metadata', () => {
    expect(PinnedMessageSchema.parse(pinned)).toEqual(pinned);
  });

  it('requires the message, pinnedBy and pinnedAt', () => {
    for (const field of ['message', 'pinnedBy', 'pinnedAt']) {
      const copy: Record<string, unknown> = { ...pinned };
      delete copy[field];
      expect(PinnedMessageSchema.safeParse(copy).success, field).toBe(false);
    }
  });

  it('refuses a non-UUID pinner and a non-ISO timestamp', () => {
    expect(
      PinnedMessageSchema.safeParse({ ...pinned, pinnedBy: 'ann' }).success,
    ).toBe(false);
    expect(
      PinnedMessageSchema.safeParse({
        ...pinned,
        pinnedAt: '2026-12-01 12:10:00',
      }).success,
    ).toBe(false);
  });
});

describe('MessagePinnedPayloadSchema', () => {
  const payload = {
    conversationId,
    messageId: '42',
    pinnedBy: conversationId,
    pinnedAt: '2026-12-01T12:10:00.000Z',
  };

  it('normalizes UUIDs to lower case and keeps the message id string', () => {
    expect(MessagePinnedPayloadSchema.parse(payload)).toEqual({
      conversationId: conversationId.toLowerCase(),
      messageId: '42',
      pinnedBy: conversationId.toLowerCase(),
      pinnedAt: '2026-12-01T12:10:00.000Z',
    });
  });

  it('requires every field and validates ids and the timestamp', () => {
    for (const field of [
      'conversationId',
      'messageId',
      'pinnedBy',
      'pinnedAt',
    ]) {
      const copy: Record<string, unknown> = { ...payload };
      delete copy[field];
      expect(MessagePinnedPayloadSchema.safeParse(copy).success, field).toBe(
        false,
      );
    }
    for (const messageId of ['0', '-1', 'm-42', 42]) {
      expect(
        MessagePinnedPayloadSchema.safeParse({ ...payload, messageId }).success,
      ).toBe(false);
    }
    expect(
      MessagePinnedPayloadSchema.safeParse({
        ...payload,
        pinnedBy: 'not-a-uuid',
      }).success,
    ).toBe(false);
  });
});

describe('MessageUnpinnedPayloadSchema', () => {
  it('normalizes the conversation UUID and refuses a bad message id', () => {
    expect(
      MessageUnpinnedPayloadSchema.parse({
        conversationId,
        messageId: '42',
      }),
    ).toEqual({
      conversationId: conversationId.toLowerCase(),
      messageId: '42',
    });
    expect(
      MessageUnpinnedPayloadSchema.safeParse({
        conversationId,
        messageId: '0',
      }).success,
    ).toBe(false);
  });
});

describe('MessageSchema', () => {
  const message = {
    id: '1',
    conversationId: conversationId.toLowerCase(),
    seq: '1',
    changeSeq: '1',
    clientId,
    kind: 'user',
    userId: conversationId.toLowerCase(),
    text: 'Hi',
    mentions: [],
    reactions: [],
    savedFrom: null,
    editedAt: null,
    deletedAt: null,
    parentId: null,
    replyToMessageId: null,
    replyTo: null,
    replyCount: 0,
    lastReplyAt: null,
    replyParticipantIds: [],
    threadSubscribed: false,
    threadUnreadCount: 0,
    createdAt: '2026-12-01T12:00:00.000Z',
  };

  it('requires the edit, delete, quote and thread fields', () => {
    expect(MessageSchema.safeParse(message).success).toBe(true);
    for (const field of [
      'editedAt',
      'deletedAt',
      'parentId',
      'replyToMessageId',
      'replyTo',
      'mentions',
      'reactions',
      'replyCount',
      'lastReplyAt',
      'replyParticipantIds',
      'threadSubscribed',
      'threadUnreadCount',
    ]) {
      const copy: Record<string, unknown> = { ...message };
      delete copy[field];
      expect(MessageSchema.safeParse(copy).success, field).toBe(false);
    }
  });

  it('accepts a live quote and a tombstone quote', () => {
    const quoted = {
      id: '42',
      userId: conversationId.toLowerCase(),
      kind: 'user' as const,
      text: 'Original',
      deletedAt: null,
    };
    expect(
      MessageSchema.safeParse({
        ...message,
        replyToMessageId: '42',
        replyTo: quoted,
      }).success,
    ).toBe(true);
    expect(
      MessageSchema.safeParse({
        ...message,
        replyToMessageId: '42',
        replyTo: {
          ...quoted,
          text: '',
          deletedAt: '2026-12-01T12:10:00.000Z',
        },
      }).success,
    ).toBe(true);
    expect(
      MessageSchema.safeParse({
        ...message,
        replyToMessageId: '42',
        replyTo: { ...quoted, kind: 'integration', userId: null },
      }).success,
    ).toBe(true);
    expect(
      MessageSchema.safeParse({
        ...message,
        replyToMessageId: '0',
        replyTo: quoted,
      }).success,
    ).toBe(false);
  });

  it('quotes only a user or integration message, never a system one', () => {
    const quoted = {
      id: '42',
      userId: null,
      kind: 'integration',
      text: 'Original',
      deletedAt: null,
    };
    expect(ReplyToSchema.safeParse(quoted).success).toBe(true);
    expect(ReplyToSchema.safeParse({ ...quoted, kind: 'system' }).success).toBe(
      false,
    );
    expect(
      MessageSchema.safeParse({
        ...message,
        replyToMessageId: '42',
        replyTo: { ...quoted, kind: 'system' },
      }).success,
    ).toBe(false);
  });

  it('refuses a negative or fractional replyCount and non-UUID participants', () => {
    for (const replyCount of [-1, 1.5]) {
      expect(MessageSchema.safeParse({ ...message, replyCount }).success).toBe(
        false,
      );
    }
    expect(
      MessageSchema.safeParse({
        ...message,
        replyParticipantIds: ['not-a-uuid'],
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
