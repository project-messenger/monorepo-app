import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import type { GithubUserTokens } from './github-oauth.js';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The encrypted token fields stored in `user_github_accounts` (KAN-133). */
export interface GithubStoredTokenColumns {
  accessTokenEncrypted: string;
  refreshTokenEncrypted: string;
  accessTokenExpiresAt: Date;
  refreshTokenExpiresAt: Date;
  tokenUpdatedAt: Date;
}

/** Stored ciphertext is damaged, uses another version or the wrong key. */
export class GithubTokenCipherError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GithubTokenCipherError';
  }
}

/**
 * Encrypts GitHub user access and refresh tokens before they reach the
 * database (ADR-0027). AES-256-GCM with a random 96-bit nonce per value and a
 * version prefix for future format changes. Errors never include tokens,
 * ciphertext or key material.
 */
@Injectable()
export class GithubTokenCipher {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private key(): Buffer | undefined {
    const value = this.config.get('GITHUB_TOKEN_ENCRYPTION_KEY', {
      infer: true,
    });
    if (!value) return undefined;
    const key = Buffer.from(value, 'base64');
    return key.length === 32 ? key : undefined;
  }

  /** `GITHUB_TOKEN_ENCRYPTION_KEY` is set and decodes to 32 bytes. */
  isConfigured(): boolean {
    return this.key() !== undefined;
  }

  encrypt(plaintext: string): string {
    const key = this.key();
    if (!key) {
      throw new GithubTokenCipherError(
        'GitHub token encryption is not configured',
      );
    }
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv, {
      authTagLength: TAG_BYTES,
    });
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${VERSION}.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
  }

  decrypt(value: string): string {
    const key = this.key();
    if (!key) {
      throw new GithubTokenCipherError(
        'GitHub token encryption is not configured',
      );
    }
    const parts = value.split('.');
    if (parts.length !== 4 || parts[0] !== VERSION) {
      throw new GithubTokenCipherError('Stored GitHub token is invalid');
    }
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new GithubTokenCipherError('Stored GitHub token is invalid');
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv, {
        authTagLength: TAG_BYTES,
      });
      decipher.setAuthTag(tag);
      return Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new GithubTokenCipherError('Stored GitHub token is invalid');
    }
  }

  /**
   * Encrypts a complete token set for `user_github_accounts`, or returns
   * `null` when encryption is not configured or GitHub did not issue the
   * expiring tokens with a refresh token that the integration needs.
   */
  encryptTokenSet(
    tokens: GithubUserTokens,
    now = new Date(),
  ): GithubStoredTokenColumns | null {
    if (
      !this.isConfigured() ||
      tokens.refreshToken === null ||
      tokens.accessTokenExpiresAt === null ||
      tokens.refreshTokenExpiresAt === null
    ) {
      return null;
    }
    return {
      accessTokenEncrypted: this.encrypt(tokens.accessToken),
      refreshTokenEncrypted: this.encrypt(tokens.refreshToken),
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
      tokenUpdatedAt: now,
    };
  }
}
