import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Environment variables win over the root .env, so a developer's local
    // .env can't change what the tests expect (CORS tests send this origin,
    // the mail test checks the sender). SMTP_HOST and SMTP_PORT still come from
    // .env: they follow MAILPIT_SMTP_PORT if a developer moved Mailpit.
    env: {
      CORS_ORIGIN: 'http://localhost:3000',
      MAIL_FROM: 'Messenger <noreply@messenger.test>',
    },
  },
});
