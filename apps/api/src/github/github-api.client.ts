import { Injectable } from '@nestjs/common';
import type { GithubInstallation, GithubRepository } from './github.schema.js';
import {
  GithubOAuthError,
  githubApiRequest,
  isJsonObject,
  parseGithubId,
} from './github-http.js';

const REPOSITORIES_PER_PAGE = 100;
const INSTALLATIONS_PER_PAGE = 100;
const MAX_PAGES = 50;

export type GithubRepositoryDetails = GithubRepository & {
  /** GitHub `repository.updated_at`; null when a minimal response omits it. */
  updatedAt: Date | null;
};

function parseRepository(value: unknown): GithubRepositoryDetails {
  if (!isJsonObject(value)) {
    throw new GithubOAuthError('GitHub repository response is invalid');
  }
  const id = parseGithubId(value.id);
  const fullName =
    typeof value.full_name === 'string' ? value.full_name.trim() : '';
  const defaultBranch =
    typeof value.default_branch === 'string' ? value.default_branch.trim() : '';
  const htmlUrl = typeof value.html_url === 'string' ? value.html_url : '';
  const updatedAt = parseTimestamp(value.updated_at);
  if (
    !id ||
    !fullName ||
    typeof value.private !== 'boolean' ||
    !defaultBranch ||
    !htmlUrl.startsWith('https://github.com/')
  ) {
    throw new GithubOAuthError('GitHub repository response is invalid');
  }
  return {
    id,
    fullName,
    isPrivate: value.private,
    defaultBranch,
    htmlUrl,
    updatedAt,
  };
}

function parseInstallation(value: unknown): GithubInstallation {
  if (!isJsonObject(value)) {
    throw new GithubOAuthError('GitHub installation response is invalid');
  }
  const id = parseGithubId(value.id);
  const account = isJsonObject(value.account) ? value.account : null;
  const login =
    account && typeof account.login === 'string' ? account.login.trim() : '';
  const type =
    account && typeof account.type === 'string' ? account.type.trim() : '';
  if (id && login && type) {
    return { id, accountLogin: login, accountType: type };
  }
  // GitHub's installation account union also includes Enterprise, which
  // exposes name/slug instead of login/type.
  const enterpriseName =
    account && typeof account.name === 'string' ? account.name.trim() : '';
  const enterpriseSlug =
    account && typeof account.slug === 'string' ? account.slug.trim() : '';
  const enterpriseLogin = enterpriseName || enterpriseSlug;
  if (id && !login && enterpriseLogin) {
    return { id, accountLogin: enterpriseLogin, accountType: 'Enterprise' };
  }
  throw new GithubOAuthError('GitHub installation response is invalid');
}

export interface GithubPullRequestSnapshot {
  number: number;
  title: string;
  body: string;
  htmlUrl: string;
  authorLogin: string;
  authorAvatarUrl: string | null;
  state: 'open' | 'closed';
  isDraft: boolean;
  headSha: string;
  createdAt: Date;
  updatedAt: Date;
  merged: boolean;
  mergedAt: Date | null;
  closedAt: Date | null;
}

function parseTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    return null;
  }
  return new Date(value);
}

function parsePullRequestSnapshot(
  value: unknown,
  expectedNumber: number,
  expectedRepositoryId: string,
): GithubPullRequestSnapshot {
  const invalid = new GithubOAuthError(
    'GitHub pull request response is invalid',
  );
  if (!isJsonObject(value)) throw invalid;
  const number = value.number;
  const base = isJsonObject(value.base) ? value.base : null;
  const baseRepo = base && isJsonObject(base.repo) ? base.repo : null;
  const repositoryId = baseRepo ? parseGithubId(baseRepo.id) : undefined;
  const title = typeof value.title === 'string' ? value.title : null;
  const body =
    value.body === null || value.body === undefined
      ? ''
      : typeof value.body === 'string'
        ? value.body
        : null;
  const htmlUrl = typeof value.html_url === 'string' ? value.html_url : null;
  const state =
    value.state === 'open' || value.state === 'closed' ? value.state : null;
  const draft = typeof value.draft === 'boolean' ? value.draft : null;
  const head = isJsonObject(value.head) ? value.head : null;
  const headSha =
    head && typeof head.sha === 'string' && head.sha.length > 0
      ? head.sha
      : null;
  const user = isJsonObject(value.user) ? value.user : null;
  const authorLogin =
    user && typeof user.login === 'string' && user.login.trim().length > 0
      ? user.login.trim()
      : null;
  const authorAvatarUrl =
    user && typeof user.avatar_url === 'string' && user.avatar_url.length > 0
      ? user.avatar_url
      : null;
  const createdAt = parseTimestamp(value.created_at);
  const updatedAt = parseTimestamp(value.updated_at);
  const mergedAt = parseTimestamp(value.merged_at);
  const closedAt = parseTimestamp(value.closed_at);
  if (
    number !== expectedNumber ||
    repositoryId !== expectedRepositoryId ||
    !title ||
    body === null ||
    !htmlUrl ||
    !state ||
    draft === null ||
    !headSha ||
    !authorLogin ||
    !createdAt ||
    !updatedAt
  ) {
    throw invalid;
  }
  return {
    number,
    title,
    body,
    htmlUrl,
    authorLogin,
    authorAvatarUrl,
    state,
    isDraft: draft,
    headSha,
    createdAt,
    updatedAt,
    merged: value.merged === true || mergedAt !== null,
    mergedAt,
    closedAt,
  };
}

/**
 * User-token GitHub API calls of the project integration (KAN-139,
 * ADR-0027): installations, repositories and a single pull request checked
 * against the expected repository id. OAuth and token exchange stay in
 * `auth/github.client.ts`.
 */
@Injectable()
export class GithubApiClient {
  /**
   * `GET /user/installations`: GitHub App installations the user can access
   * through their user token, across pages (ADR-0027). Lets the UI choose an
   * installation without copying its id from the Setup URL.
   */
  async fetchUserInstallations(token: string): Promise<GithubInstallation[]> {
    const installations: GithubInstallation[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await githubApiRequest(
        token,
        `/user/installations?per_page=${INSTALLATIONS_PER_PAGE}&page=${page}`,
        'installations request',
      );
      if (!isJsonObject(body) || !Array.isArray(body.installations)) {
        throw new GithubOAuthError('GitHub installations response is invalid');
      }
      for (const entry of body.installations) {
        installations.push(parseInstallation(entry));
      }
      if (body.installations.length < INSTALLATIONS_PER_PAGE) break;
    }
    return installations;
  }

  /**
   * Repositories of one GitHub App installation that this user can access
   * through their user token. Checks the setup URL's `installation_id` against
   * GitHub instead of trusting it (ADR-0027).
   */
  async fetchInstallationRepositories(
    token: string,
    installationId: string,
  ): Promise<GithubRepositoryDetails[]> {
    if (!/^[1-9][0-9]{0,18}$/.test(installationId)) {
      throw new GithubOAuthError('Invalid GitHub installation id');
    }
    const repositories: GithubRepositoryDetails[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await githubApiRequest(
        token,
        `/user/installations/${installationId}/repositories?per_page=${REPOSITORIES_PER_PAGE}&page=${page}`,
        'installation repositories request',
      );
      if (!isJsonObject(body) || !Array.isArray(body.repositories)) {
        throw new GithubOAuthError(
          'GitHub installation repositories response is invalid',
        );
      }
      for (const entry of body.repositories) {
        repositories.push(parseRepository(entry));
      }
      if (body.repositories.length < REPOSITORIES_PER_PAGE) break;
    }
    return repositories;
  }

  /** `GET /repos/{owner}/{repo}` with the user token, to check its access. */
  async fetchRepository(
    token: string,
    fullName: string,
  ): Promise<GithubRepositoryDetails> {
    const parts = fullName.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new GithubOAuthError('Invalid GitHub repository name');
    }
    const body = await githubApiRequest(
      token,
      `/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`,
      'repository request',
    );
    return parseRepository(body);
  }

  /**
   * `GET /repos/{owner}/{repo}/pulls/{number}` for a manual task link. The
   * response must belong to the connected repository id, not merely to the
   * stored owner/name.
   */
  async fetchPullRequest(
    token: string,
    fullName: string,
    number: number,
    expectedRepositoryId: string,
  ): Promise<GithubPullRequestSnapshot> {
    const parts = fullName.split('/');
    if (
      parts.length !== 2 ||
      !parts[0] ||
      !parts[1] ||
      !Number.isSafeInteger(number) ||
      number <= 0 ||
      parseGithubId(expectedRepositoryId) !== expectedRepositoryId
    ) {
      throw new GithubOAuthError('Invalid GitHub pull request reference');
    }
    const body = await githubApiRequest(
      token,
      `/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/pulls/${number}`,
      'pull request request',
    );
    return parsePullRequestSnapshot(body, number, expectedRepositoryId);
  }
}
