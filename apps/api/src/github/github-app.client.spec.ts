import { createPrivateKey, generateKeyPairSync, verify } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { GithubAppClient, GithubAppError } from './github-app.client.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const privateBase64 = Buffer.from(privatePem, 'utf8').toString('base64');

function config(
  values: Partial<Record<keyof Env, string>>,
): ConfigService<Env, true> {
  return {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>;
}

function configured() {
  return new GithubAppClient(
    config({
      GITHUB_APP_ID: '123456',
      GITHUB_APP_PRIVATE_KEY: privateBase64,
    }),
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GithubAppClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('needs the app id and a valid private key', () => {
    expect(new GithubAppClient(config({})).isConfigured()).toBe(false);
    expect(
      new GithubAppClient(config({ GITHUB_APP_ID: '123456' })).isConfigured(),
    ).toBe(false);
    expect(
      new GithubAppClient(
        config({
          GITHUB_APP_ID: '123456',
          GITHUB_APP_PRIVATE_KEY: Buffer.from('not a key').toString('base64'),
        }),
      ).isConfigured(),
    ).toBe(false);
    expect(configured().isConfigured()).toBe(true);
  });

  it('creates a verifiable RS256 app JWT with a backdated iat and 9 minute exp', () => {
    const jwt = configured().createAppJwt(1_800_000_000);
    const [header, payload, signature] = jwt.split('.');
    expect(header).toBeDefined();
    expect(payload).toBeDefined();
    expect(signature).toBeDefined();
    expect(
      JSON.parse(Buffer.from(header!, 'base64url').toString('utf8')),
    ).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(
      JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8')),
    ).toEqual({
      iat: 1_800_000_000 - 60,
      exp: 1_800_000_000 + 9 * 60,
      iss: '123456',
    });
    expect(
      verify(
        'RSA-SHA256',
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature!, 'base64url'),
      ),
    ).toBe(true);
  });

  it('exchanges the JWT for an installation token and keeps the expiry', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        token: 'ghs_installation_secret',
        expires_at: '2026-12-22T12:00:00Z',
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await configured().createInstallationToken('987654321', [
      '123456789',
    ]);

    expect(result).toEqual({
      token: 'ghs_installation_secret',
      expiresAt: new Date('2026-12-22T12:00:00Z'),
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.github.com/app/installations/987654321/access_tokens',
    );
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    });
    expect(init.body).toBe(JSON.stringify({ repository_ids: [123456789] }));
    const authorization = (init.headers as Record<string, string>)
      .Authorization;
    expect(authorization).toMatch(/^Bearer [^.]+\.[^.]+\.[^.]+$/);
    expect(authorization).not.toContain(privateBase64);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('refuses an installation token without a valid repository scope', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    for (const repositoryIds of [[], ['0'], ['abc'], ['9007199254740993']]) {
      await expect(
        configured().createInstallationToken('987654321', repositoryIds),
      ).rejects.toBeInstanceOf(GithubAppError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not expose the token or key in safe errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('network failed ghs_secret')),
    );

    const error = await configured()
      .createInstallationToken('987654321', ['123456789'])
      .then(
        () => undefined,
        (err: unknown) => err,
      );

    expect(error).toBeInstanceOf(GithubAppError);
    expect((error as Error).message).toBe(
      'GitHub installation token request failed',
    );
    expect((error as Error).message).not.toContain('ghs_secret');
  });

  it('reports HTTP failures and invalid payloads without values', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ message: 'secret' }, 403)),
    );
    await expect(
      configured().createInstallationToken('987654321', ['123456789']),
    ).rejects.toMatchObject({
      message: 'GitHub installation token request failed with 403',
      status: 403,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ token: '', expires_at: 'x' })),
    );
    await expect(
      configured().createInstallationToken('987654321', ['123456789']),
    ).rejects.toThrow('GitHub installation token response is invalid');
  });

  it('uses the generated key pair to parse the base64 PEM', () => {
    const parsed = createPrivateKey(privatePem);
    expect(parsed.type).toBe('private');
    expect(privatePem).toContain('-----BEGIN PRIVATE KEY-----');
  });
});
