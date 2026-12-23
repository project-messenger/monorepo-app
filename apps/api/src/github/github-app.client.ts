import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';

const API_URL = 'https://api.github.com';
const API_VERSION = '2022-11-28';
const USER_AGENT = 'messenger-api';
const REQUEST_TIMEOUT_MS = 10_000;

/** A failed GitHub App server-side call (JWT or installation token). */
export class GithubAppError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'GithubAppError';
    this.status = status;
  }
}

export interface GithubInstallationToken {
  token: string;
  expiresAt: Date;
}

function base64url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

/**
 * GitHub App server authentication (KAN-139, ADR-0027): signs a short-lived
 * RS256 JWT with the app private key and exchanges it for a one-hour
 * installation access token. The private key, JWT and installation tokens are
 * never logged or returned to clients.
 */
@Injectable()
export class GithubAppClient {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private app(): { appId: string; privateKey: KeyObject } | undefined {
    const appId = this.config.get('GITHUB_APP_ID', { infer: true });
    const encodedKey = this.config.get('GITHUB_APP_PRIVATE_KEY', {
      infer: true,
    });
    if (!appId || !encodedKey) return undefined;
    try {
      const pem = Buffer.from(encodedKey, 'base64').toString('utf8');
      return { appId, privateKey: createPrivateKey(pem) };
    } catch {
      return undefined;
    }
  }

  isConfigured(): boolean {
    return this.app() !== undefined;
  }

  /** GitHub App JWT: `iat` 60 s back, `exp` 9 minutes ahead (limit 10). */
  createAppJwt(nowSeconds = Math.floor(Date.now() / 1000)): string {
    const app = this.app();
    if (!app) throw new GithubAppError('GitHub App is not configured');
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64url(
      JSON.stringify({
        iat: nowSeconds - 60,
        exp: nowSeconds + 9 * 60,
        iss: app.appId,
      }),
    );
    const unsigned = `${header}.${payload}`;
    const signature = sign(
      'RSA-SHA256',
      Buffer.from(unsigned, 'utf8'),
      app.privateKey,
    ).toString('base64url');
    return `${unsigned}.${signature}`;
  }

  /**
   * `POST /app/installations/{id}/access_tokens`, valid for one hour and
   * restricted to the given repositories (ADR-0027: manual PR link must not
   * gain access to any other repository of the installation).
   */
  async createInstallationToken(
    installationId: string,
    repositoryIds: readonly string[],
  ): Promise<GithubInstallationToken> {
    if (!/^[1-9][0-9]{0,18}$/.test(installationId)) {
      throw new GithubAppError('Invalid GitHub installation id');
    }
    const repositoryNumbers: number[] = [];
    for (const repositoryId of repositoryIds) {
      if (!/^[1-9][0-9]{0,18}$/.test(repositoryId)) {
        throw new GithubAppError('Invalid GitHub repository id');
      }
      const number = Number(repositoryId);
      if (!Number.isSafeInteger(number) || number <= 0) {
        throw new GithubAppError('Invalid GitHub repository id');
      }
      repositoryNumbers.push(number);
    }
    if (repositoryNumbers.length === 0) {
      throw new GithubAppError('GitHub installation token needs repositories');
    }
    const jwt = this.createAppJwt();
    let response: Response;
    try {
      response = await fetch(
        `${API_URL}/app/installations/${installationId}/access_tokens`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${jwt}`,
            'Content-Type': 'application/json',
            'X-GitHub-Api-Version': API_VERSION,
            'User-Agent': USER_AGENT,
          },
          body: JSON.stringify({ repository_ids: repositoryNumbers }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch {
      throw new GithubAppError('GitHub installation token request failed');
    }
    if (!response.ok) {
      throw new GithubAppError(
        `GitHub installation token request failed with ${response.status}`,
        response.status,
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new GithubAppError(
        'GitHub installation token response returned invalid JSON',
      );
    }
    if (
      typeof body !== 'object' ||
      body === null ||
      !('token' in body) ||
      typeof body.token !== 'string' ||
      body.token.length === 0 ||
      !('expires_at' in body) ||
      typeof body.expires_at !== 'string'
    ) {
      throw new GithubAppError('GitHub installation token response is invalid');
    }
    const expiresAt = new Date(body.expires_at);
    if (Number.isNaN(expiresAt.getTime())) {
      throw new GithubAppError('GitHub installation token response is invalid');
    }
    return { token: body.token, expiresAt };
  }
}
