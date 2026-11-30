import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Environment variables win over the root .env, so a developer's local
    // .env can't change what the tests expect (CORS tests send this origin,
    // the mail test checks the sender). SMTP_HOST is the local Mailpit, so a
    // real SMTP server in .env never gets the test mail. SMTP_PORT still comes
    // from .env: it follows MAILPIT_SMTP_PORT if a developer moved Mailpit.
    env: {
      CORS_ORIGIN: 'http://localhost:3000',
      SMTP_HOST: '127.0.0.1',
      MAIL_FROM: 'Messenger <noreply@messenger.test>',
    },
  },
});
