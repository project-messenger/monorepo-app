import type { Message } from '@app/shared';
import { fakeDatabase } from '../../test/fake-database.js';
import type { MessagesService } from '../conversations/messages.service.js';
import { GithubNotificationsService } from './github-notifications.service.js';
import type { GithubPullRequestRow } from './github-pull-requests.store.js';

function pr(
  overrides: Partial<GithubPullRequestRow> = {},
): GithubPullRequestRow {
  return {
    id: 'pr-1',
    connectionId: 'conn-1',
    number: 55,
    title: 'Public title',
    body: '',
    htmlUrl: 'https://github.com/octo/messenger/pull/55',
    authorLogin: 'octocat',
    authorAvatarUrl: null,
    state: 'open',
    isDraft: false,
    headSha: 'a'.repeat(40),
    checksState: null,
    checksTotal: null,
    checksPassed: null,
    checksFailed: null,
    checksPending: null,
    checksUpdatedAt: null,
    checksNotifiedSha: null,
    checksNotifiedState: null,
    openedProcessedAt: null,
    mergeProcessedAt: null,
    createdAt: new Date('2026-12-22T10:00:00Z'),
    updatedAt: new Date('2026-12-22T11:00:00Z'),
    mergedAt: null,
    closedAt: null,
    ...overrides,
  };
}

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm-1',
    conversationId: 'channel-1',
    seq: '1',
    changeSeq: '1',
    clientId: '00000000-0000-4000-8000-000000000001',
    kind: 'integration',
    userId: null,
    text: 'text',
    savedFrom: null,
    parentId: null,
    replyCount: 0,
    lastReplyAt: null,
    replyParticipantIds: [],
    createdAt: '2026-12-22T10:00:00.000Z',
    ...overrides,
  };
}

const project = { id: 'project-1', key: 'GIT' };
const privateConnection = {
  id: 'conn-1',
  channelId: 'channel-1',
  repositoryPrivate: true,
};
const publicConnection = {
  id: 'conn-1',
  channelId: 'channel-1',
  repositoryPrivate: false,
};

describe('GithubNotificationsService', () => {
  it('posts a safe private PR opened root and remembers the thread root', async () => {
    const fake = fakeDatabase([[{ number: 1 }, { number: 2 }], [], [], []]);
    const root = message({ text: 'PR по задаче GIT-1, GIT-2 открыт.' });
    const addIntegrationMessage = vi.fn(
      async (_tx: unknown, conversationId: string, text: string) =>
        message({ ...root, conversationId, text }),
    );
    const service = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);

    const messages = await service.notifyOpened(
      fake.db as never,
      project,
      privateConnection,
      pr(),
    );

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      kind: 'integration',
      userId: null,
      text: 'PR по задаче GIT-1, GIT-2 открыт.',
    });
    expect(addIntegrationMessage).toHaveBeenCalledWith(
      fake.db,
      'channel-1',
      'PR по задаче GIT-1, GIT-2 открыт.',
      undefined,
    );
    expect(
      fake.queries.some(
        (query) =>
          query.kind === 'insert' &&
          (query.args.values as { rootMessageId?: string } | undefined)
            ?.rootMessageId === root.id,
      ),
    ).toBe(true);
    expect(
      fake.queries.find((query) => query.kind === 'update')?.args.set,
    ).toEqual({ openedProcessedAt: expect.any(Date) });
  });

  it('posts a delayed opened event in the existing thread instead of dropping it', async () => {
    const fake = fakeDatabase([
      [{ number: 7 }],
      [{ rootMessageId: 'm-1' }],
      [],
    ]);
    const addIntegrationMessage = vi.fn(
      async (
        _tx: unknown,
        conversationId: string,
        text: string,
        parentId?: string,
      ) => message({ conversationId, text, parentId }),
    );
    const service = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);

    const messages = await service.notifyOpened(
      fake.db as never,
      project,
      privateConnection,
      pr(),
    );

    expect(messages).toHaveLength(1);
    expect(addIntegrationMessage).toHaveBeenCalledWith(
      fake.db,
      'channel-1',
      'PR по задаче GIT-7 открыт.',
      'm-1',
    );
    expect(
      fake.queries.some(
        (query) =>
          query.kind === 'insert' &&
          (query.args.values as { rootMessageId?: string } | undefined)
            ?.rootMessageId !== undefined,
      ),
    ).toBe(false);
    expect(
      fake.queries.find((query) => query.kind === 'update')?.args.set,
    ).toEqual({ openedProcessedAt: expect.any(Date) });
  });

  it('does not post opened again after it was processed', async () => {
    const fake = fakeDatabase([]);
    const addIntegrationMessage = vi.fn();
    const service = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);

    await expect(
      service.notifyOpened(
        fake.db as never,
        project,
        privateConnection,
        pr({ openedProcessedAt: new Date() }),
      ),
    ).resolves.toEqual([]);
    expect(addIntegrationMessage).not.toHaveBeenCalled();
    expect(fake.queries).toEqual([]);
  });

  it('posts a public PR reply under the existing root with title, author and checks', async () => {
    const fake = fakeDatabase([[{ number: 7 }], [{ rootMessageId: 'm-1' }]]);
    const addIntegrationMessage = vi.fn(
      async (_tx: unknown, conversationId: string, text: string) =>
        message({ conversationId, text, parentId: 'm-1' }),
    );
    const service = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);

    const messages = await service.notifyEvent(
      fake.db as never,
      project,
      publicConnection,
      pr({
        checksState: 'success',
        checksTotal: 2,
        checksPassed: 2,
        checksFailed: 0,
        checksPending: 0,
        checksUpdatedAt: new Date(),
      }),
      'review_requested',
    );

    expect(addIntegrationMessage).toHaveBeenCalledWith(
      fake.db,
      'channel-1',
      [
        'PR #55 «Public title» (@octocat): запрошено ревью',
        'https://github.com/octo/messenger/pull/55',
        'Проверки пройдены (2/2)',
      ].join('\n'),
      'm-1',
    );
    expect(messages).toHaveLength(1);
  });

  it('notifies the final CI result once per head commit', async () => {
    const fake = fakeDatabase([[{ number: 7 }], [], [], [], []]);
    const texts: string[] = [];
    const addIntegrationMessage = vi.fn(
      async (_tx: unknown, conversationId: string, text: string) => {
        texts.push(text);
        return message({ conversationId, text });
      },
    );
    const service = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);
    const row = pr({
      checksState: 'success',
      checksTotal: 1,
      checksPassed: 1,
      checksFailed: 0,
      checksPending: 0,
      checksUpdatedAt: new Date(),
    });

    const first = await service.notifyFinalChecksIfNeeded(
      fake.db as never,
      project,
      privateConnection,
      row,
    );
    expect(first).toHaveLength(2);
    expect(texts).toEqual([
      'PR по задаче GIT-7.',
      'Проверки PR по задаче GIT-7 завершены.',
    ]);
    const update = fake.queries.find((query) => query.kind === 'update');
    expect(update?.args.set).toEqual({
      checksNotifiedSha: row.headSha,
      checksNotifiedState: 'success',
    });

    addIntegrationMessage.mockClear();
    const already = await service.notifyFinalChecksIfNeeded(
      fake.db as never,
      project,
      privateConnection,
      {
        ...row,
        checksNotifiedSha: row.headSha,
        checksNotifiedState: 'success',
      },
    );
    expect(already).toEqual([]);
    expect(addIntegrationMessage).not.toHaveBeenCalled();
  });

  it('posts a later failure on the same head after an earlier success', async () => {
    const fake = fakeDatabase([[{ number: 7 }], [], [], []]);
    const texts: string[] = [];
    const addIntegrationMessage = vi.fn(
      async (_tx: unknown, conversationId: string, text: string) => {
        texts.push(text);
        return message({ conversationId, text });
      },
    );
    const service = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);

    await service.notifyFinalChecksIfNeeded(
      fake.db as never,
      project,
      privateConnection,
      pr({
        checksState: 'failure',
        checksTotal: 2,
        checksPassed: 1,
        checksFailed: 1,
        checksPending: 0,
        checksUpdatedAt: new Date(),
        checksNotifiedSha: 'a'.repeat(40),
        checksNotifiedState: 'success',
      }),
    );

    expect(texts).toEqual([
      'PR по задаче GIT-7.',
      'Проверки PR по задаче GIT-7 не пройдены.',
    ]);
  });

  it('posts a final state once for a legacy row with only checksNotifiedSha', async () => {
    const fake = fakeDatabase([[{ number: 7 }], [], [], []]);
    const addIntegrationMessage = vi.fn(
      async (_tx: unknown, conversationId: string, text: string) =>
        message({ conversationId, text }),
    );
    const service = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);

    await service.notifyFinalChecksIfNeeded(
      fake.db as never,
      project,
      privateConnection,
      pr({
        checksState: 'success',
        checksTotal: 1,
        checksPassed: 1,
        checksFailed: 0,
        checksPending: 0,
        checksUpdatedAt: new Date(),
        checksNotifiedSha: 'a'.repeat(40),
        checksNotifiedState: null,
      }),
    );

    expect(addIntegrationMessage).toHaveBeenCalledTimes(2);
  });

  it('skips final CI while checks are pending and truncates huge task key lists', async () => {
    const pendingMessages = vi.fn();
    const pendingService = new GithubNotificationsService({
      addIntegrationMessage: pendingMessages,
    } as unknown as MessagesService);
    const pendingResult = await pendingService.notifyFinalChecksIfNeeded(
      {} as never,
      project,
      privateConnection,
      pr({
        checksState: 'pending',
        checksTotal: 1,
        checksPassed: 0,
        checksFailed: 0,
        checksPending: 1,
        checksUpdatedAt: new Date(),
      }),
    );
    expect(pendingResult).toEqual([]);
    expect(pendingMessages).not.toHaveBeenCalled();

    const manyTasks = Array.from({ length: 600 }, (_, index) => ({
      number: index + 1,
    }));
    const hugeFake = fakeDatabase([manyTasks, [], [], [], []]);
    const addIntegrationMessage = vi.fn(
      async (_tx: unknown, conversationId: string, text: string) =>
        message({ conversationId, text }),
    );
    const hugeService = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);
    await hugeService.notifyFinalChecksIfNeeded(
      hugeFake.db as never,
      project,
      privateConnection,
      pr({
        checksState: 'success',
        checksTotal: 1,
        checksPassed: 1,
        checksFailed: 0,
        checksPending: 0,
        checksUpdatedAt: new Date(),
      }),
    );
    const sentText = addIntegrationMessage.mock.calls[0]?.[2] as string;
    expect(sentText).toHaveLength(4000);
    expect(sentText.endsWith('…')).toBe(true);
  });

  it('posts merge as a new root and maps it when no thread exists in the channel', async () => {
    const fake = fakeDatabase([[{ number: 3 }], [], [], []]);
    const addIntegrationMessage = vi.fn(
      async (_tx: unknown, conversationId: string, text: string) =>
        message({ id: 'm-merge', conversationId, text }),
    );
    const service = new GithubNotificationsService({
      addIntegrationMessage,
    } as unknown as MessagesService);

    const messages = await service.notifyMerged(
      fake.db as never,
      project,
      privateConnection,
      pr({ state: 'merged' }),
    );

    expect(messages).toHaveLength(1);
    expect(addIntegrationMessage).toHaveBeenCalledWith(
      fake.db,
      'channel-1',
      'PR по задаче GIT-3 влит.',
      undefined,
    );
    expect(
      fake.queries.some(
        (query) =>
          query.kind === 'insert' &&
          (query.args.values as { rootMessageId?: string } | undefined)
            ?.rootMessageId === 'm-merge',
      ),
    ).toBe(true);
  });
});
