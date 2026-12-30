import { generateKeyPairSync } from 'node:crypto';
import { envSchema } from './env.schema.js';

describe('envSchema', () => {
  it('uses defaults when variables are not set', () => {
    expect(envSchema.parse({})).toEqual({
      PORT: 3001,
      CORS_ORIGIN: 'http://localhost:3000',
      POSTGRES_HOST: '127.0.0.1',
      POSTGRES_PORT: 5432,
      POSTGRES_DB: 'messenger',
      POSTGRES_USER: 'messenger',
      POSTGRES_PASSWORD: 'messenger_local',
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: 6379,
      REDIS_DB: 0,
      REDIS_SOCKET_IO_KEY: 'socket.io',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: 1025,
      SMTP_SECURE: false,
      MAIL_FROM: 'Messenger <noreply@messenger.test>',
      RATE_LIMIT_ENABLED: true,
      TRUST_PROXY: 0,
    });
  });

  it('converts PORT from a string to a number', () => {
    expect(envSchema.parse({ PORT: '4000' }).PORT).toBe(4000);
  });

  it.each(['abc', '0', '70000', '30.5'])('rejects PORT=%s', (port) => {
    const result = envSchema.safeParse({ PORT: port });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['PORT']);
  });

  it('only enables the optional metrics listener on a valid port', () => {
    expect(envSchema.parse({}).METRICS_PORT).toBeUndefined();
    expect(envSchema.parse({ METRICS_PORT: '9091' }).METRICS_PORT).toBe(9091);
    expect(envSchema.safeParse({ METRICS_PORT: '65536' }).success).toBe(false);
  });

  it('accepts CORS_ORIGIN as an origin', () => {
    expect(
      envSchema.parse({ CORS_ORIGIN: 'https://app.example.com' }).CORS_ORIGIN,
    ).toBe('https://app.example.com');
  });

  it('accepts custom service addresses and converts ports and Redis database', () => {
    expect(
      envSchema.parse({
        POSTGRES_HOST: 'db.example.com',
        POSTGRES_PORT: '55432',
        POSTGRES_DB: 'custom_db',
        POSTGRES_USER: 'custom_user',
        POSTGRES_PASSWORD: 'local_test_password',
        REDIS_HOST: 'redis.example.com',
        REDIS_PORT: '56379',
        REDIS_DB: '2',
      }),
    ).toMatchObject({
      POSTGRES_HOST: 'db.example.com',
      POSTGRES_PORT: 55432,
      POSTGRES_DB: 'custom_db',
      POSTGRES_USER: 'custom_user',
      POSTGRES_PASSWORD: 'local_test_password',
      REDIS_HOST: 'redis.example.com',
      REDIS_PORT: 56379,
      REDIS_DB: 2,
    });
  });

  it.each(['POSTGRES_PORT', 'REDIS_PORT', 'SMTP_PORT'])(
    'rejects invalid %s values',
    (key) => {
      for (const value of ['abc', '', '0', '65536', '30.5']) {
        const result = envSchema.safeParse({ [key]: value });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.path).toEqual([key]);
      }
    },
  );

  it.each(['abc', '-1', '1.5'])('rejects REDIS_DB=%s', (value) => {
    expect(envSchema.safeParse({ REDIS_DB: value }).success).toBe(false);
  });

  it.each([
    'POSTGRES_HOST',
    'POSTGRES_DB',
    'POSTGRES_USER',
    'POSTGRES_PASSWORD',
    'REDIS_HOST',
    'REDIS_SOCKET_IO_KEY',
    'SMTP_HOST',
    'SMTP_USER',
    'SMTP_PASSWORD',
    'MAIL_FROM',
    'GITHUB_CLIENT_ID',
    'GITHUB_CLIENT_SECRET',
  ])('rejects an empty %s', (key) => {
    const result = envSchema.safeParse({ [key]: '' });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([key]);
  });

  it.each([
    'not-a-url',
    'localhost:3000',
    'ftp://app.example.com',
    'http://localhost:3000/',
    'http://a.com/app',
  ])('rejects CORS_ORIGIN=%s', (origin) => {
    const result = envSchema.safeParse({ CORS_ORIGIN: origin });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['CORS_ORIGIN']);
  });

  it.each([
    ['true', true],
    ['false', false],
    ['1', true],
    ['0', false],
  ])('reads SMTP_SECURE=%s as %s', (value, expected) => {
    expect(envSchema.parse({ SMTP_SECURE: value }).SMTP_SECURE).toBe(expected);
  });

  it('rejects SMTP_SECURE that is not a boolean word', () => {
    const result = envSchema.safeParse({ SMTP_SECURE: 'maybe' });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['SMTP_SECURE']);
  });

  it.each([
    ['true', true],
    ['false', false],
    ['1', true],
    ['0', false],
  ])('reads RATE_LIMIT_ENABLED=%s as %s', (value, expected) => {
    expect(
      envSchema.parse({ RATE_LIMIT_ENABLED: value }).RATE_LIMIT_ENABLED,
    ).toBe(expected);
  });

  it('rejects RATE_LIMIT_ENABLED that is not a boolean word', () => {
    const result = envSchema.safeParse({ RATE_LIMIT_ENABLED: 'maybe' });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['RATE_LIMIT_ENABLED']);
  });

  it.each(['0', '1', '10'])('reads TRUST_PROXY=%s as a number', (value) => {
    expect(envSchema.parse({ TRUST_PROXY: value }).TRUST_PROXY).toBe(
      Number(value),
    );
  });

  it.each(['abc', '-1', '1.5', '11'])('rejects TRUST_PROXY=%s', (value) => {
    const result = envSchema.safeParse({ TRUST_PROXY: value });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['TRUST_PROXY']);
  });

  it('accepts an SMTP login with a password', () => {
    expect(
      envSchema.parse({ SMTP_USER: 'mailer', SMTP_PASSWORD: 'secret' }),
    ).toMatchObject({ SMTP_USER: 'mailer', SMTP_PASSWORD: 'secret' });
  });

  it.each([{ SMTP_USER: 'mailer' }, { SMTP_PASSWORD: 'secret' }])(
    'rejects only one of SMTP_USER and SMTP_PASSWORD: %o',
    (env) => {
      const result = envSchema.safeParse(env);

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['SMTP_PASSWORD']);
    },
  );

  it('accepts GitHub OAuth credentials with an optional callback URL', () => {
    expect(
      envSchema.parse({
        GITHUB_CLIENT_ID: ' client ',
        GITHUB_CLIENT_SECRET: 'secret',
        GITHUB_OAUTH_CALLBACK_URL:
          'http://localhost:3001/api/auth/github/callback',
      }),
    ).toMatchObject({
      GITHUB_CLIENT_ID: 'client',
      GITHUB_CLIENT_SECRET: 'secret',
      GITHUB_OAUTH_CALLBACK_URL:
        'http://localhost:3001/api/auth/github/callback',
    });
  });

  it.each([{ GITHUB_CLIENT_ID: 'id' }, { GITHUB_CLIENT_SECRET: 'secret' }])(
    'rejects only one of GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET: %o',
    (env) => {
      const result = envSchema.safeParse(env);

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['GITHUB_CLIENT_SECRET']);
    },
  );

  it.each(['', 'not-a-url', 'ftp://github.example/callback'])(
    'rejects GITHUB_OAUTH_CALLBACK_URL=%s',
    (value) => {
      const result = envSchema.safeParse({ GITHUB_OAUTH_CALLBACK_URL: value });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual([
        'GITHUB_OAUTH_CALLBACK_URL',
      ]);
    },
  );

  it('accepts complete GitHub App integration settings', () => {
    const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    const key = Buffer.alloc(32, 5).toString('base64');

    expect(
      envSchema.parse({
        GITHUB_APP_ID: '123456',
        GITHUB_APP_SLUG: 'messenger-test',
        GITHUB_APP_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
        GITHUB_TOKEN_ENCRYPTION_KEY: key,
        GITHUB_WEBHOOK_SECRET: 'webhook-secret',
        GITHUB_LINK_CALLBACK_URL:
          'https://example.test/api/auth/github/link/callback',
      }),
    ).toMatchObject({
      GITHUB_APP_ID: '123456',
      GITHUB_APP_SLUG: 'messenger-test',
      GITHUB_TOKEN_ENCRYPTION_KEY: key,
      GITHUB_WEBHOOK_SECRET: 'webhook-secret',
      GITHUB_LINK_CALLBACK_URL:
        'https://example.test/api/auth/github/link/callback',
    });
  });

  it.each([
    ['GITHUB_APP_ID', 'abc'],
    ['GITHUB_APP_ID', '0'],
    ['GITHUB_APP_SLUG', 'bad slug'],
    ['GITHUB_APP_PRIVATE_KEY', 'not-base64'],
    ['GITHUB_APP_PRIVATE_KEY', Buffer.from('not a key').toString('base64')],
    ['GITHUB_TOKEN_ENCRYPTION_KEY', Buffer.alloc(16).toString('base64')],
    ['GITHUB_TOKEN_ENCRYPTION_KEY', 'not-base64'],
    ['GITHUB_WEBHOOK_SECRET', ''],
    ['GITHUB_LINK_CALLBACK_URL', 'ftp://example.test/callback'],
  ])('rejects invalid %s=%s', (key, value) => {
    const result = envSchema.safeParse({ [key]: value });
    expect(result.success).toBe(false);
  });
});
