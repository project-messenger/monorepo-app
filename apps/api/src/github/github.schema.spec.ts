import {
  CreateGithubConnectionRequestSchema,
  GithubInstallationIdSchema,
  LinkGithubPullRequestRequestSchema,
  UpdateGithubConnectionRequestSchema,
} from './github.schema.js';

const CHANNEL = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const STATUS = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';

describe('GithubInstallationIdSchema', () => {
  it('accepts a positive decimal GitHub id', () => {
    expect(GithubInstallationIdSchema.parse('123456789')).toBe('123456789');
    expect(GithubInstallationIdSchema.parse('9223372036854775807')).toBe(
      '9223372036854775807',
    );
  });

  it.each(['0', '-1', '1.5', 'abc', '9223372036854775808'])(
    'rejects %j',
    (value) => {
      expect(GithubInstallationIdSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('CreateGithubConnectionRequestSchema', () => {
  it('accepts ids, a channel and omitted auto-transitions', () => {
    expect(
      CreateGithubConnectionRequestSchema.parse({
        installationId: '123456789',
        repositoryId: '987654321',
        channelId: CHANNEL,
      }),
    ).toEqual({
      installationId: '123456789',
      repositoryId: '987654321',
      channelId: CHANNEL,
    });
  });

  it('accepts explicit auto-transitions and `null` to disable one', () => {
    expect(
      CreateGithubConnectionRequestSchema.parse({
        installationId: '123456789',
        repositoryId: '987654321',
        channelId: CHANNEL,
        autoTransitions: { openedStatusId: STATUS, mergedStatusId: null },
      }),
    ).toMatchObject({
      autoTransitions: { openedStatusId: STATUS, mergedStatusId: null },
    });
  });

  it('rejects a non-UUID channel and a non-numeric repository id', () => {
    const result = CreateGithubConnectionRequestSchema.safeParse({
      installationId: '123456789',
      repositoryId: 'owner/repo',
      channelId: 'general',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toEqual([
      'repositoryId',
      'channelId',
    ]);
  });
});

describe('UpdateGithubConnectionRequestSchema', () => {
  it('accepts a channel, a transition, or several transitions', () => {
    expect(
      UpdateGithubConnectionRequestSchema.parse({ channelId: CHANNEL }),
    ).toEqual({ channelId: CHANNEL });
    expect(
      UpdateGithubConnectionRequestSchema.parse({
        autoTransitions: { closedStatusId: null },
      }),
    ).toEqual({ autoTransitions: { closedStatusId: null } });
    expect(
      UpdateGithubConnectionRequestSchema.parse({
        channelId: CHANNEL,
        autoTransitions: { openedStatusId: STATUS },
      }),
    ).toEqual({
      channelId: CHANNEL,
      autoTransitions: { openedStatusId: STATUS },
    });
  });

  it.each([{}, { autoTransitions: {} }])(
    'rejects %j without a field to change',
    (body) => {
      const result = UpdateGithubConnectionRequestSchema.safeParse(body);

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]).toMatchObject({
        path: [],
        code: 'custom',
      });
    },
  );
});

describe('LinkGithubPullRequestRequestSchema', () => {
  it('trims the URL', () => {
    expect(
      LinkGithubPullRequestRequestSchema.parse({
        url: '  https://github.com/owner/repo/pull/123  ',
      }),
    ).toEqual({ url: 'https://github.com/owner/repo/pull/123' });
  });

  it('rejects an empty URL', () => {
    expect(
      LinkGithubPullRequestRequestSchema.safeParse({ url: '   ' }).success,
    ).toBe(false);
  });
});
