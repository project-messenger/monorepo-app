import { GithubOAuthError } from '../auth/github.client.js';
import type { GithubUserTokensService } from '../auth/github-user-tokens.service.js';
import type { GithubApiClient } from './github-api.client.js';
import { GithubRepositoryAccessService } from './github-repository-access.service.js';

const REPO = {
  id: '987654321',
  fullName: 'octo/private',
  isPrivate: true,
};

function setup(result: unknown, actionError?: unknown) {
  const github = {
    fetchRepository: vi.fn(async () => {
      if (actionError) throw actionError;
      return result;
    }),
  };
  const tokens = {
    withValidToken: vi.fn(
      async (_userId: string, action: (token: string) => Promise<unknown>) => {
        if (result === null && !actionError) return null;
        try {
          return await action('ghu_token');
        } catch (error) {
          if (result === null) return null;
          throw error;
        }
      },
    ),
  };
  const service = new GithubRepositoryAccessService(
    tokens as unknown as Pick<GithubUserTokensService, 'withValidToken'>,
    github as unknown as Pick<GithubApiClient, 'fetchRepository'>,
  );
  return { service, tokens, github };
}

describe('GithubRepositoryAccessService', () => {
  it('grants access to a public repository without asking GitHub', async () => {
    const { service, tokens, github } = setup({ ...REPO, isPrivate: false });

    await expect(
      service.check('user-1', { ...REPO, isPrivate: false }),
    ).resolves.toBe('granted');
    expect(tokens.withValidToken).not.toHaveBeenCalled();
    expect(github.fetchRepository).not.toHaveBeenCalled();
  });

  it('checks a private repository with the user token and matching repository id', async () => {
    const { service, tokens, github } = setup(REPO);

    await expect(service.check('user-1', REPO)).resolves.toBe('granted');
    expect(tokens.withValidToken).toHaveBeenCalledWith(
      'user-1',
      expect.any(Function),
    );
    expect(github.fetchRepository).toHaveBeenCalledWith(
      'ghu_token',
      'octo/private',
    );
  });

  it('denies access when the name now belongs to another repository id', async () => {
    const { service } = setup({ ...REPO, id: '111111111' });

    await expect(service.check('user-1', REPO)).resolves.toBe(
      'repository_access_denied',
    );
  });

  it('answers github_not_linked when there is no usable token', async () => {
    const { service } = setup(null);

    await expect(service.check('user-1', REPO)).resolves.toBe(
      'github_not_linked',
    );
  });

  it.each([403, 404])(
    'answers repository_access_denied on GitHub %s',
    async (status) => {
      const { service } = setup(
        {},
        new GithubOAuthError('GitHub repository request failed', { status }),
      );

      await expect(service.check('user-1', REPO)).resolves.toBe(
        'repository_access_denied',
      );
    },
  );

  it('rethrows rate-limited 403 and other failures so the caller can answer 503', async () => {
    const rateLimited = setup(
      {},
      new GithubOAuthError('GitHub repository request failed', {
        status: 403,
        rateLimited: true,
      }),
    );
    await expect(
      rateLimited.service.check('user-1', REPO),
    ).rejects.toMatchObject({ status: 403, rateLimited: true });

    const failing = setup(
      {},
      new GithubOAuthError('GitHub repository request failed', { status: 500 }),
    );
    await expect(failing.service.check('user-1', REPO)).rejects.toMatchObject({
      status: 500,
    });
  });
});
