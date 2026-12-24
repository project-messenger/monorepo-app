import { Inject, Injectable } from '@nestjs/common';
import { GithubOAuthError } from '../auth/github.client.js';
import { GithubUserTokensService } from '../auth/github-user-tokens.service.js';
import type { GithubRepository } from './github.schema.js';
import { GithubApiClient } from './github-api.client.js';

export type GithubRepositoryAccess =
  'granted' | 'github_not_linked' | 'repository_access_denied';

/**
 * Checks whether the current user may see a repository's data (ADR-0027):
 * a public repository is readable by every project member; a private one is
 * checked through the user's own GitHub token (refreshed by
 * GithubUserTokensService when needed). GitHub errors other than "no access"
 * bubble up so callers answer `503 github_unavailable` instead of falsely
 * saying the user has no access.
 */
@Injectable()
export class GithubRepositoryAccessService {
  constructor(
    private readonly tokens: GithubUserTokensService,
    @Inject(GithubApiClient)
    private readonly github: Pick<GithubApiClient, 'fetchRepository'>,
  ) {}

  async check(
    userId: string,
    repository: Pick<GithubRepository, 'id' | 'fullName' | 'isPrivate'>,
  ): Promise<GithubRepositoryAccess> {
    if (!repository.isPrivate) return 'granted';
    let granted = false;
    try {
      const result = await this.tokens.withValidToken(userId, async (token) => {
        const fetched = await this.github.fetchRepository(
          token,
          repository.fullName,
        );
        // Names can be reused after a rename; only the immutable GitHub id
        // proves this is the connected repository.
        granted = fetched.id === repository.id;
        return true;
      });
      if (result === null) return 'github_not_linked';
      return granted ? 'granted' : 'repository_access_denied';
    } catch (error) {
      if (
        error instanceof GithubOAuthError &&
        !error.rateLimited &&
        (error.status === 403 || error.status === 404)
      ) {
        return 'repository_access_denied';
      }
      throw error;
    }
  }
}
