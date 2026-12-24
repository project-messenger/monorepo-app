import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { GithubIntegrationConfig } from './github-integration.config.js';

const REQUIRED: Partial<Record<keyof Env, string>> = {
  GITHUB_CLIENT_ID: 'client-id',
  GITHUB_CLIENT_SECRET: 'client-secret',
  GITHUB_APP_ID: '123456',
  GITHUB_APP_SLUG: 'messenger-test',
  GITHUB_APP_PRIVATE_KEY: 'base64-key',
  GITHUB_TOKEN_ENCRYPTION_KEY: 'base64-encryption-key',
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
};

function config(
  values: Partial<Record<keyof Env, string>>,
): ConfigService<Env, true> {
  return {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>;
}

describe('GithubIntegrationConfig', () => {
  it('is configured only with every GitHub App setting', () => {
    expect(new GithubIntegrationConfig(config(REQUIRED)).isConfigured()).toBe(
      true,
    );
    for (const key of Object.keys(REQUIRED) as Array<keyof Env>) {
      const values = { ...REQUIRED };
      delete values[key];
      const integration = new GithubIntegrationConfig(config(values));
      expect(integration.isConfigured(), key).toBe(false);
      expect(integration.installUrl(), key).toBeNull();
    }
  });

  it('builds the installation URL from the app slug', () => {
    expect(new GithubIntegrationConfig(config(REQUIRED)).installUrl()).toBe(
      'https://github.com/apps/messenger-test/installations/new',
    );
  });
});
