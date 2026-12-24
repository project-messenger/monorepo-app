import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';

/**
 * Whether the server has every setting of the GitHub App integration
 * (ADR-0027). A partially configured app still starts, but settings report
 * `configured: false` and integration actions answer 503.
 */
@Injectable()
export class GithubIntegrationConfig {
  constructor(private readonly config: ConfigService<Env, true>) {}

  isConfigured(): boolean {
    return Boolean(
      this.config.get('GITHUB_CLIENT_ID', { infer: true }) &&
      this.config.get('GITHUB_CLIENT_SECRET', { infer: true }) &&
      this.config.get('GITHUB_APP_ID', { infer: true }) &&
      this.config.get('GITHUB_APP_SLUG', { infer: true }) &&
      this.config.get('GITHUB_APP_PRIVATE_KEY', { infer: true }) &&
      this.config.get('GITHUB_TOKEN_ENCRYPTION_KEY', { infer: true }) &&
      this.config.get('GITHUB_WEBHOOK_SECRET', { infer: true }),
    );
  }

  /** GitHub App installation URL, or `null` while the app is incomplete. */
  installUrl(): string | null {
    if (!this.isConfigured()) return null;
    const slug = this.config.get('GITHUB_APP_SLUG', { infer: true });
    return slug
      ? `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`
      : null;
  }
}
