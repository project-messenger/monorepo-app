import { generateKeyPairSync } from 'node:crypto';
import { defineConfig } from 'vitest/config';

const githubAppPrivateKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
}).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Every test worker gets its own Socket.IO Redis key prefix (e2e-setup),
    // so parallel suites in one Redis do not answer each other's fetchSockets().
    setupFiles: ['./test/e2e-setup.ts'],
    // Environment variables win over the root .env, so a developer's local
    // .env can't change what the tests expect (CORS tests send this origin,
    // the mail test checks the sender). SMTP_HOST is the local Mailpit, so a
    // real SMTP server in .env never gets the test mail. SMTP_PORT still comes
    // from .env: it follows MAILPIT_SMTP_PORT if a developer moved Mailpit.
    env: {
      CORS_ORIGIN: 'http://localhost:3000',
      SMTP_HOST: '127.0.0.1',
      MAIL_FROM: 'Messenger <noreply@messenger.test>',
      // Most e2e suites exercise other rules, not the rate limits: keep the
      // public auth routes unlimited there. test/rate-limit.e2e-spec.ts
      // overrides RATE_LIMIT_SETTINGS to turn them on for its own app.
      RATE_LIMIT_ENABLED: 'false',
      TRUST_PROXY: '0',
      // Fake GitHub App credentials for test/github-auth.e2e-spec.ts: GitHub
      // itself is mocked (global fetch), so nothing leaves the test process.
      GITHUB_CLIENT_ID: 'test-github-client-id',
      GITHUB_CLIENT_SECRET: 'test-github-client-secret',
      GITHUB_OAUTH_CALLBACK_URL:
        'http://localhost:3001/api/auth/github/callback',
      // GitHub App integration (KAN-139, ADR-0027). The private key is made
      // for this test process; GitHub is mocked and no real token is issued.
      GITHUB_APP_ID: '123456',
      GITHUB_APP_SLUG: 'messenger-test',
      GITHUB_APP_PRIVATE_KEY: Buffer.from(githubAppPrivateKey, 'utf8').toString(
        'base64',
      ),
      GITHUB_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      GITHUB_WEBHOOK_SECRET: 'test-github-webhook-secret',
      GITHUB_LINK_CALLBACK_URL:
        'http://localhost:3001/api/auth/github/link/callback',
    },
  },
});
