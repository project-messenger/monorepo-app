import { createPrivateKey } from 'node:crypto';
import { z } from 'zod';

function isBase64(value: string): boolean {
  return (
    value.length % 4 === 0 &&
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      value,
    )
  );
}

function isPemPrivateKey(value: string): boolean {
  try {
    const decoded = Buffer.from(value, 'base64').toString('utf8');
    if (!isBase64(value) || !decoded.includes('-----BEGIN')) return false;
    createPrivateKey(decoded);
    return true;
  } catch {
    return false;
  }
}

function is32ByteBase64Key(value: string): boolean {
  if (!isBase64(value)) return false;
  const decoded = Buffer.from(value, 'base64');
  return (
    decoded.length === 32 &&
    decoded.toString('base64').replace(/=+$/, '') === value.replace(/=+$/, '')
  );
}

/**
 * Environment variables of the backend. ConfigModule validates `process.env` and
 * the root `.env` against this schema at startup: an invalid value stops the app
 * with the variable name in the error. Variables with a default are optional.
 */
const envObject = z.object({
  // Values in the environment are strings, so numbers are coerced.
  METRICS_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  // The frontend address allowed by CORS. The browser sends it in the `Origin`
  // header without a path or trailing slash, so anything else would never match.
  // `abort: true` stops here on an invalid URL, so `new URL()` below never throws.
  CORS_ORIGIN: z
    .url({ protocol: /^https?$/, abort: true })
    .refine((value) => new URL(value).origin === value, {
      message: 'must be an origin without a path, e.g. http://localhost:3000',
    })
    .default('http://localhost:3000'),
  POSTGRES_HOST: z.string().trim().min(1).default('127.0.0.1'),
  POSTGRES_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
  POSTGRES_DB: z.string().min(1).default('messenger'),
  POSTGRES_USER: z.string().min(1).default('messenger'),
  POSTGRES_PASSWORD: z.string().min(1).default('messenger_local'),
  REDIS_HOST: z.string().trim().min(1).default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  REDIS_DB: z.coerce.number().int().min(0).default(0),
  // Socket.IO Redis adapter pub/sub key prefix. Instances of one deployment
  // share it; separate logical deployments sharing a Redis need different keys.
  REDIS_SOCKET_IO_KEY: z.string().trim().min(1).default('socket.io'),
  // Outgoing mail over SMTP (ADR-0015). The defaults point at the local Mailpit
  // from `pnpm infra:up`: it takes mail on port 1025 without TLS or a login.
  SMTP_HOST: z.string().trim().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  // true: TLS from the first byte (usually port 465). false: a plain connection
  // that switches to TLS if the server offers STARTTLS (587, 25, Mailpit).
  // `z.coerce.boolean()` would read the string "false" as true; stringbool
  // knows "true"/"false", "1"/"0", "yes"/"no", "on"/"off".
  SMTP_SECURE: z.stringbool().default(false),
  // Mailpit needs no login, so both are optional; set both or neither.
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  // The sender of every email, "Name <address>".
  MAIL_FROM: z
    .string()
    .trim()
    .min(1)
    .default('Messenger <noreply@messenger.test>'),
  // Rate limiting of public auth routes (KAN-124). false turns it off
  // completely: no Redis calls and no rate-limit headers.
  RATE_LIMIT_ENABLED: z.stringbool().default(true),
  // How many reverse proxies in front of the API may set X-Forwarded-For.
  // Passed to Express `trust proxy`: 0 ignores the header (the socket address
  // is the client), 1 trusts the nearest proxy (e.g. the dev Nginx).
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  // GitHub App for "Sign in with GitHub" (KAN-56). Set both or neither: the
  // app still starts without them, and the GitHub route answers oauth_failed.
  // Secrets live in .env or the stand's secrets, never in git.
  GITHUB_CLIENT_ID: z.string().trim().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  // Where GitHub sends the browser back; must match the app's callback URL.
  // Optional fallback when the browser host does not match CORS_ORIGIN (e.g. a
  // direct API or proxy on another domain). When the proxy forwards the
  // browser host equal to CORS_ORIGIN, the callback stays on CORS_ORIGIN.
  GITHUB_OAUTH_CALLBACK_URL: z
    .url({ protocol: /^https?$/, abort: true })
    .optional(),
  // GitHub App for the repository integration (KAN-139, ADR-0027). The app
  // starts without these, but integration endpoints answer 503 until every
  // required value is set. Secrets live only in .env or stand secrets.
  GITHUB_APP_ID: z
    .string()
    .trim()
    .regex(/^[1-9][0-9]{0,19}$/)
    .optional(),
  GITHUB_APP_SLUG: z
    .string()
    .trim()
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i)
    .optional(),
  // Base64 of the PEM private key: one line in .env, decoded on the server.
  GITHUB_APP_PRIVATE_KEY: z
    .string()
    .trim()
    .min(1)
    .refine(isPemPrivateKey, {
      message: 'must be base64 of a PEM private key',
    })
    .optional(),
  // Base64 of a 32-byte AES-256-GCM key for linked GitHub tokens.
  GITHUB_TOKEN_ENCRYPTION_KEY: z
    .string()
    .trim()
    .min(1)
    .refine(is32ByteBase64Key, {
      message: 'must be base64 of exactly 32 bytes',
    })
    .optional(),
  GITHUB_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Fallback callback for connecting a GitHub account to an already signed-in
  // user; derived like GITHUB_OAUTH_CALLBACK_URL when omitted.
  GITHUB_LINK_CALLBACK_URL: z
    .url({ protocol: /^https?$/, abort: true })
    .optional(),
});

// SMTP_USER and SMTP_PASSWORD are checked together, so the rule is on the whole object.
export const envSchema = envObject
  .refine(
    (env) =>
      (env.SMTP_USER === undefined) === (env.SMTP_PASSWORD === undefined),
    {
      message: 'set both SMTP_USER and SMTP_PASSWORD, or neither',
      path: ['SMTP_PASSWORD'],
    },
  )
  .refine(
    (env) =>
      (env.GITHUB_CLIENT_ID === undefined) ===
      (env.GITHUB_CLIENT_SECRET === undefined),
    {
      message: 'set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or neither',
      path: ['GITHUB_CLIENT_SECRET'],
    },
  );

export type Env = z.infer<typeof envSchema>;
