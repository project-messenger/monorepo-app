import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import type { GithubUserTokens } from './github-oauth.js';
import {
  GithubTokenCipher,
  GithubTokenCipherError,
} from './github-token-cipher.js';

const KEY = Buffer.alloc(32, 3).toString('base64');

function config(value?: string): ConfigService<Env, true> {
  return {
    get: (key: keyof Env) =>
      key === 'GITHUB_TOKEN_ENCRYPTION_KEY' ? value : undefined,
  } as unknown as ConfigService<Env, true>;
}

const TOKENS: GithubUserTokens = {
  accessToken: 'ghu_access_secret',
  refreshToken: 'ghr_refresh_secret',
  accessTokenExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
  refreshTokenExpiresAt: new Date('2027-06-01T00:00:00.000Z'),
};

describe('GithubTokenCipher', () => {
  it('encrypts and decrypts tokens with a fresh nonce', () => {
    const cipher = new GithubTokenCipher(config(KEY));

    const first = cipher.encrypt('ghu_secret');
    const second = cipher.encrypt('ghu_secret');

    expect(cipher.isConfigured()).toBe(true);
    expect(first).toMatch(/^v1\./);
    expect(first).not.toContain('ghu_secret');
    expect(second).not.toBe(first);
    expect(cipher.decrypt(first)).toBe('ghu_secret');
    expect(cipher.decrypt(second)).toBe('ghu_secret');
  });

  it('rejects a tampered, malformed or differently keyed ciphertext', () => {
    const cipher = new GithubTokenCipher(config(KEY));
    const encrypted = cipher.encrypt('ghu_secret');
    const parts = encrypted.split('.');
    // Flip a significant base64url digit (the last digit of a 10-byte value
    // can carry only ignored padding bits, so changing it decoded the same).
    parts[3] = `${parts[3][0] === 'A' ? 'B' : 'A'}${parts[3].slice(1)}`;

    expect(() => cipher.decrypt(parts.join('.'))).toThrow(
      GithubTokenCipherError,
    );
    expect(() => cipher.decrypt('broken')).toThrow(GithubTokenCipherError);
    expect(() =>
      new GithubTokenCipher(
        config(Buffer.alloc(32, 4).toString('base64')),
      ).decrypt(encrypted),
    ).toThrow(GithubTokenCipherError);
  });

  it('is not configured without a 32-byte key', () => {
    const cipher = new GithubTokenCipher(config());
    expect(cipher.isConfigured()).toBe(false);
    expect(() => cipher.encrypt('ghu_secret')).toThrow(GithubTokenCipherError);
    expect(
      new GithubTokenCipher(
        config(Buffer.alloc(16).toString('base64')),
      ).isConfigured(),
    ).toBe(false);
  });

  it('stores complete token sets with expiry times and refuses incomplete ones', () => {
    const cipher = new GithubTokenCipher(config(KEY));
    const now = new Date('2026-12-22T00:00:00.000Z');

    const stored = cipher.encryptTokenSet(TOKENS, now);

    expect(stored).toMatchObject({
      accessTokenExpiresAt: TOKENS.accessTokenExpiresAt,
      refreshTokenExpiresAt: TOKENS.refreshTokenExpiresAt,
      tokenUpdatedAt: now,
    });
    expect(cipher.decrypt(stored!.accessTokenEncrypted)).toBe(
      TOKENS.accessToken,
    );
    expect(cipher.decrypt(stored!.refreshTokenEncrypted)).toBe(
      TOKENS.refreshToken,
    );
    expect(
      cipher.encryptTokenSet({ ...TOKENS, refreshToken: null }, now),
    ).toBeNull();
    expect(
      new GithubTokenCipher(config()).encryptTokenSet(TOKENS, now),
    ).toBeNull();
  });
});
