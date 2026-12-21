import {
  CreateChecklistItemRequestSchema,
  CreateTaskRequestSchema,
  HistoryValueSchema,
  TaskListQuerySchema,
  TaskSourceSchema,
  UpdateChecklistItemRequestSchema,
  UpdateTaskRequestSchema,
} from './tasks.schema.js';

const CONVERSATION = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const USER = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';

describe('CreateTaskRequestSchema', () => {
  it('accepts a title alone and normalizes ids', () => {
    expect(
      CreateTaskRequestSchema.parse({
        title: '  Fix login  ',
        statusId: CONVERSATION.toUpperCase(),
        assigneeId: USER.toUpperCase(),
        priority: 'high',
        dueDate: '2026-12-31',
        source: { conversationId: CONVERSATION.toUpperCase(), messageId: '42' },
      }),
    ).toEqual({
      title: 'Fix login',
      statusId: CONVERSATION,
      assigneeId: USER,
      priority: 'high',
      dueDate: '2026-12-31',
      source: { conversationId: CONVERSATION, messageId: '42' },
    });
  });

  it('allows clearing assignee, dueDate and source with null', () => {
    expect(
      CreateTaskRequestSchema.parse({
        title: 'Fix login',
        assigneeId: null,
        dueDate: null,
        source: null,
      }),
    ).toMatchObject({ assigneeId: null, dueDate: null, source: null });
  });

  it('requires a non-blank title of at most 200 characters without NUL', () => {
    for (const title of ['', '   ', 'a'.repeat(201), 'a\u0000b']) {
      expect(CreateTaskRequestSchema.safeParse({ title }).success).toBe(false);
    }
    expect(
      CreateTaskRequestSchema.safeParse({ title: 'a'.repeat(200) }).success,
    ).toBe(true);
  });

  it('validates the description, priority, date and checklist text', () => {
    expect(
      CreateTaskRequestSchema.safeParse({
        title: 'T',
        description: 'a'.repeat(10001),
      }).success,
    ).toBe(false);
    expect(
      CreateTaskRequestSchema.safeParse({ title: 'T', priority: 'critical' })
        .success,
    ).toBe(false);
    expect(
      CreateTaskRequestSchema.safeParse({ title: 'T', dueDate: '31.12.2026' })
        .success,
    ).toBe(false);
    for (const dueDate of ['0000-01-01', '0000-12-31']) {
      expect(
        CreateTaskRequestSchema.safeParse({ title: 'T', dueDate }).success,
      ).toBe(false);
    }
    expect(
      CreateTaskRequestSchema.safeParse({ title: 'T', dueDate: '0001-01-01' })
        .success,
    ).toBe(true);
    expect(
      CreateTaskRequestSchema.safeParse({
        title: 'T',
        checklist: [{ text: '   ' }],
      }).success,
    ).toBe(false);
    expect(
      CreateTaskRequestSchema.safeParse({
        title: 'T',
        checklist: [{ text: 'a'.repeat(201) }],
      }).success,
    ).toBe(false);
  });

  it('keeps checklist items in order and validates their text', () => {
    const parsed = CreateTaskRequestSchema.parse({
      title: 'T',
      checklist: [
        { text: ' First ', isDone: true },
        { text: 'Second' },
        { text: 'Third' },
      ],
    });

    expect(parsed.checklist).toEqual([
      { text: 'First', isDone: true },
      { text: 'Second' },
      { text: 'Third' },
    ]);
    expect(
      CreateTaskRequestSchema.safeParse({
        title: 'T',
        checklist: ['First'],
      }).success,
    ).toBe(false);
  });

  it('rejects an invalid project/status id', () => {
    expect(
      CreateTaskRequestSchema.safeParse({ title: 'T', statusId: 'nope' })
        .success,
    ).toBe(false);
    expect(
      CreateTaskRequestSchema.safeParse({ title: 'T', assigneeId: 'nope' })
        .success,
    ).toBe(false);
  });
});

describe('UpdateTaskRequestSchema', () => {
  it('requires at least one editable field', () => {
    expect(UpdateTaskRequestSchema.safeParse({}).success).toBe(false);
  });

  it('accepts nullable fields and validates values', () => {
    expect(
      UpdateTaskRequestSchema.parse({
        title: ' New ',
        description: '',
        assigneeId: null,
        dueDate: null,
        priority: 'low',
      }),
    ).toEqual({
      title: 'New',
      description: '',
      assigneeId: null,
      dueDate: null,
      priority: 'low',
    });
    expect(
      UpdateTaskRequestSchema.safeParse({ dueDate: '2026-02-30' }).success,
    ).toBe(false);
    expect(UpdateTaskRequestSchema.safeParse({ title: ' ' }).success).toBe(
      false,
    );
  });
});

describe('checklist schemas', () => {
  it('validates create and update bodies', () => {
    expect(CreateChecklistItemRequestSchema.parse({ text: ' Step ' })).toEqual({
      text: 'Step',
    });
    expect(
      CreateChecklistItemRequestSchema.safeParse({ text: '' }).success,
    ).toBe(false);
    expect(UpdateChecklistItemRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateChecklistItemRequestSchema.parse({ isDone: true })).toEqual({
      isDone: true,
    });
    expect(
      UpdateChecklistItemRequestSchema.safeParse({ text: 'a'.repeat(201) })
        .success,
    ).toBe(false);
  });
});

describe('TaskSourceSchema', () => {
  it('accepts a bigint-sized positive message id in a string', () => {
    expect(
      TaskSourceSchema.parse({
        conversationId: CONVERSATION,
        messageId: '9223372036854775807',
      }),
    ).toEqual({
      conversationId: CONVERSATION,
      messageId: '9223372036854775807',
    });
  });

  it.each(['0', '-1', 'abc', '9223372036854775808', '92233720368547758070'])(
    'rejects message id %j',
    (messageId) => {
      expect(
        TaskSourceSchema.safeParse({ conversationId: CONVERSATION, messageId })
          .success,
      ).toBe(false);
    },
  );
});

describe('TaskListQuerySchema', () => {
  it('normalizes ids and validates priority, dates and archived', () => {
    expect(
      TaskListQuerySchema.parse({
        statusId: CONVERSATION.toUpperCase(),
        assigneeId: USER,
        priority: 'urgent',
        dueFrom: '2026-12-01',
        dueTo: '2026-12-31',
        sourceConversationId: CONVERSATION,
        sourceMessageId: '7',
        archived: 'true',
      }),
    ).toEqual({
      statusId: CONVERSATION,
      assigneeId: USER,
      priority: 'urgent',
      dueFrom: '2026-12-01',
      dueTo: '2026-12-31',
      sourceConversationId: CONVERSATION,
      sourceMessageId: '7',
      archived: 'true',
    });
    expect(TaskListQuerySchema.safeParse({ archived: 'false' }).success).toBe(
      true,
    );
    expect(TaskListQuerySchema.safeParse({ archived: 'yes' }).success).toBe(
      false,
    );
    expect(TaskListQuerySchema.safeParse({ statusId: 'bad' }).success).toBe(
      false,
    );
    expect(
      TaskListQuerySchema.safeParse({ dueFrom: '2026-13-01' }).success,
    ).toBe(false);
    expect(
      TaskListQuerySchema.safeParse({ dueFrom: '0000-01-01' }).success,
    ).toBe(false);
    expect(TaskListQuerySchema.safeParse({ dueTo: '0000-12-31' }).success).toBe(
      false,
    );
    expect(
      TaskListQuerySchema.safeParse({ priority: 'critical' }).success,
    ).toBe(false);
  });
});

describe('HistoryValueSchema', () => {
  it('accepts scalars, references and null', () => {
    expect(HistoryValueSchema.parse('text')).toBe('text');
    expect(HistoryValueSchema.parse({ id: USER, label: 'Ann' })).toEqual({
      id: USER,
      label: 'Ann',
    });
    expect(HistoryValueSchema.parse(true)).toBe(true);
    expect(HistoryValueSchema.parse(false)).toBe(false);
    expect(HistoryValueSchema.parse(null)).toBeNull();
    expect(HistoryValueSchema.safeParse(42).success).toBe(false);
  });
});

describe('board schemas (KAN-121)', () => {
  it('accepts board query filters and `assigneeId=none`', async () => {
    const { BoardQuerySchema } = await import('./tasks.schema.js');
    expect(
      BoardQuerySchema.parse({
        assigneeId: USER.toUpperCase(),
        priority: 'high',
        dueFrom: '2026-12-01',
        dueTo: '2026-12-31',
      }),
    ).toEqual({
      assigneeId: USER,
      priority: 'high',
      dueFrom: '2026-12-01',
      dueTo: '2026-12-31',
    });
    expect(BoardQuerySchema.parse({ assigneeId: 'none' })).toEqual({
      assigneeId: 'none',
    });
    expect(BoardQuerySchema.safeParse({ assigneeId: 'nope' }).success).toBe(
      false,
    );
    expect(BoardQuerySchema.safeParse({ priority: 'critical' }).success).toBe(
      false,
    );
  });

  it('validates column names, trims them and limits them to 1–100', async () => {
    const { CreateBoardColumnRequestSchema, UpdateBoardColumnRequestSchema } =
      await import('./tasks.schema.js');
    expect(
      CreateBoardColumnRequestSchema.parse({ name: '  In review  ' }),
    ).toEqual({ name: 'In review' });
    expect(UpdateBoardColumnRequestSchema.parse({ name: 'Done' })).toEqual({
      name: 'Done',
    });
    for (const name of ['', '   ', 'a'.repeat(101), 'a\u0000b']) {
      expect(CreateBoardColumnRequestSchema.safeParse({ name }).success).toBe(
        false,
      );
    }
    expect(
      CreateBoardColumnRequestSchema.safeParse({ name: 'a'.repeat(100) })
        .success,
    ).toBe(true);
  });

  it('requires every column id exactly once in a reorder', async () => {
    const { ReorderBoardColumnsRequestSchema } =
      await import('./tasks.schema.js');
    expect(
      ReorderBoardColumnsRequestSchema.parse({
        columnIds: [USER.toUpperCase(), CONVERSATION],
      }),
    ).toEqual({ columnIds: [USER, CONVERSATION] });
    expect(
      ReorderBoardColumnsRequestSchema.safeParse({ columnIds: [] }).success,
    ).toBe(false);
    expect(
      ReorderBoardColumnsRequestSchema.safeParse({
        columnIds: [USER, USER],
      }).success,
    ).toBe(false);
    expect(
      ReorderBoardColumnsRequestSchema.safeParse({ columnIds: ['bad'] })
        .success,
    ).toBe(false);
  });

  it('validates move requests and blockedReason', async () => {
    const { MoveTaskRequestSchema, UpdateTaskRequestSchema } =
      await import('./tasks.schema.js');
    expect(
      MoveTaskRequestSchema.parse({
        statusId: USER.toUpperCase(),
        beforeTaskId: null,
      }),
    ).toEqual({ statusId: USER, beforeTaskId: null });
    expect(
      MoveTaskRequestSchema.safeParse({
        statusId: USER,
        beforeTaskId: 'bad',
      }).success,
    ).toBe(false);
    expect(
      UpdateTaskRequestSchema.parse({
        blockedReason: '  Waiting for API  ',
      }),
    ).toEqual({ blockedReason: 'Waiting for API' });
    expect(UpdateTaskRequestSchema.parse({ blockedReason: null })).toEqual({
      blockedReason: null,
    });
    for (const blockedReason of ['', '   ', 'a'.repeat(201), 'a\u0000b']) {
      expect(UpdateTaskRequestSchema.safeParse({ blockedReason }).success).toBe(
        false,
      );
    }
    expect(
      UpdateTaskRequestSchema.safeParse({ blockedReason: 'x'.repeat(200) })
        .success,
    ).toBe(true);
  });
});
