import { describe, expect, it } from 'vitest';
import {
  CreateGithubConnectionRequestSchema,
  GithubInstallationIdSchema,
  LinkGithubPullRequestRequestSchema,
  RemoveGithubConnectionQuerySchema,
  UpdateGithubConnectionRequestSchema,
} from './github.schema.js';

const CHANNEL = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const CONNECTION = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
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
  const expected = {
    expectedConnectionId: CONNECTION,
    expectedVersion: 1,
  };

  it('accepts a channel, a transition, or several transitions', () => {
    expect(
      UpdateGithubConnectionRequestSchema.parse({
        ...expected,
        channelId: CHANNEL,
      }),
    ).toEqual({ ...expected, channelId: CHANNEL });
    expect(
      UpdateGithubConnectionRequestSchema.parse({
        ...expected,
        autoTransitions: { closedStatusId: null },
      }),
    ).toEqual({ ...expected, autoTransitions: { closedStatusId: null } });
    expect(
      UpdateGithubConnectionRequestSchema.parse({
        ...expected,
        channelId: CHANNEL,
        autoTransitions: { openedStatusId: STATUS },
      }),
    ).toEqual({
      ...expected,
      channelId: CHANNEL,
      autoTransitions: { openedStatusId: STATUS },
    });
  });

  it.each([
    { expectedConnectionId: CONNECTION, expectedVersion: 1 },
    {
      expectedConnectionId: CONNECTION,
      expectedVersion: 1,
      autoTransitions: {},
    },
  ])('rejects %j without a field to change', (body) => {
    const result = UpdateGithubConnectionRequestSchema.safeParse(body);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: [],
      code: 'custom',
    });
  });

  it('requires the expected connection id and a positive integer version', () => {
    const missing = UpdateGithubConnectionRequestSchema.safeParse({
      channelId: CHANNEL,
    });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues.map((issue) => issue.path[0])).toEqual([
      'expectedConnectionId',
      'expectedVersion',
    ]);

    for (const expectedVersion of [0, -1, 1.5, 'one']) {
      expect(
        UpdateGithubConnectionRequestSchema.safeParse({
          expectedConnectionId: CONNECTION,
          expectedVersion,
          channelId: CHANNEL,
        }).success,
      ).toBe(false);
    }
  });
});

describe('RemoveGithubConnectionQuerySchema', () => {
  it('coerces the decimal version from the query string', () => {
    expect(
      RemoveGithubConnectionQuerySchema.parse({
        expectedConnectionId: CONNECTION,
        expectedVersion: '3',
      }),
    ).toEqual({ expectedConnectionId: CONNECTION, expectedVersion: 3 });
  });

  it.each([
    { expectedConnectionId: CONNECTION },
    { expectedVersion: '1' },
    { expectedConnectionId: CONNECTION, expectedVersion: '0' },
    { expectedConnectionId: CONNECTION, expectedVersion: '1.5' },
    { expectedConnectionId: CONNECTION, expectedVersion: 'one' },
  ])('rejects %j', (query) => {
    expect(RemoveGithubConnectionQuerySchema.safeParse(query).success).toBe(
      false,
    );
  });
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
