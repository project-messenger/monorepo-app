import { MetricsService } from './monitoring/metrics.service.js';
import {
  monitorHttp,
  HttpMonitoringInterceptor,
} from './monitoring/http-monitoring.js';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createValidationPipe } from './common/validation.js';
import { standardSchemaConverter } from './common/openapi-standard-schema.js';
import type { Env } from './config/env.schema.js';
import { RATE_LIMIT_EXPOSED_HEADERS } from './rate-limit/rate-limit.headers.js';
import {
  IO_ADAPTER_OPTIONS,
  RedisIoAdapter,
} from './realtime/redis-io.adapter.js';

const GITHUB_WEBHOOK_PATH = '/api/github/webhooks';
const GITHUB_WEBHOOK_BODY_LIMIT = 2 * 1024 * 1024;

/**
 * GitHub webhooks need the raw bytes for HMAC verification and can exceed
 * Express's 100 KB JSON default (a PR body alone can be up to 65k characters).
 * Capture the body only on the webhook route: other routes keep the default
 * limit and do not retain raw bytes. The route's JSON parser registered later
 * skips the request because its stream is already consumed.
 */
function captureGithubWebhookBody(
  req: Request & { rawBody?: Buffer },
  res: Response,
  next: NextFunction,
): void {
  if (req.method !== 'POST' || req.path !== '/') {
    next();
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let finished = false;
  req.on('data', (chunk: Buffer) => {
    if (finished) return;
    size += chunk.length;
    if (size > GITHUB_WEBHOOK_BODY_LIMIT) {
      finished = true;
      res.status(413).json({ statusCode: 413, message: 'Payload Too Large' });
      req.resume();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (finished) return;
    finished = true;
    req.rawBody = Buffer.concat(chunks);
    next();
  });
  req.on('error', (error) => {
    if (finished) return;
    finished = true;
    next(error);
  });
}

/**
 * App-wide settings that live outside AppModule. Shared by main.ts and e2e tests,
 * so tests run the app exactly as it is started.
 */
export function setupApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // Every route starts with /api: GET /api/health, not GET /health.
  app.setGlobalPrefix('api');

  // Express `trust proxy` decides whose address `req.ip` is (KAN-124). With 0
  // (default) X-Forwarded-For is ignored and the socket address counts; with 1
  // the API trusts the nearest reverse proxy (the dev Nginx), which overwrites
  // X-Forwarded-For with the client's address. Never trust more hops than
  // there are proxies in front, or clients can pick their rate-limit IP.
  const trustProxy = config.get('TRUST_PROXY', { infer: true });
  const expressApp: { set(setting: string, value: unknown): unknown } = app
    .getHttpAdapter()
    .getInstance();
  expressApp.set('trust proxy', trustProxy);

  app.use(monitorHttp(app.get(MetricsService), trustProxy));
  app.useGlobalInterceptors(new HttpMonitoringInterceptor());

  // An array (not a string) makes the server answer only to a matching Origin;
  // other origins get no Access-Control-Allow-Origin header. `credentials` lets
  // the frontend (another origin: :3000 → :3001) send and receive the session
  // cookie with `fetch(..., { credentials: 'include' })`, see ADR-0013.
  // `exposedHeaders` lets the browser read the rate-limit headers of a 429
  // (Retry-After, X-RateLimit-*; KAN-124); without it fetch sees none.
  const frontendOrigin = config.get('CORS_ORIGIN', { infer: true });
  app.enableCors({
    origin: [frontendOrigin],
    credentials: true,
    exposedHeaders: [...RATE_LIMIT_EXPOSED_HEADERS, 'X-Request-ID'],
  });

  // CSRF: CORS alone does not stop a foreign site — the browser still sends its
  // POST, CORS only hides the answer. This rejects state-changing requests
  // (POST, PUT, PATCH, DELETE) from other origins with 403 before body parsing,
  // guards and handlers, so `register` cannot create a user for a foreign site.
  // :3000 → :3001 is cross-origin (though same-site), so the frontend has to be
  // listed: CORS origins are not trusted here automatically. Requests without
  // browser headers (curl, tests) pass. See ADR-0013 and
  // https://docs.nestjs.com/security/csrf.md
  app.enableCsrfProtection({ trustedOrigins: [frontendOrigin] });

  // The webhook capture runs after CSRF but before Nest's default body parsers
  // (registered during app.init()), so the large-body exception stays scoped to
  // GitHub and cross-origin browser requests are rejected before reading it.
  app.use(GITHUB_WEBHOOK_PATH, captureGithubWebhookBody);

  // Validates `@Body({ schema })` and friends with Zod; a 400 lists field errors
  // as `errors: [{ path, message }]` (src/common/validation.ts).
  app.useGlobalPipes(createValidationPipe());

  // Swagger UI at /api/docs, the OpenAPI JSON at /api/docs-json. Must run after
  // setGlobalPrefix: the document reads the prefix into its paths.
  SwaggerModule.setup('docs', app, () => createOpenApiDocument(app), {
    useGlobalPrefix: true,
  });

  // socket.io without Redis (OpenAPI generator, most e2e tests); main.ts
  // replaces it with the Redis one (`connectWebSockets()`). Set here so both
  // handle a socket's events in the same order (IO_ADAPTER_OPTIONS).
  app.useWebSocketAdapter(new IoAdapter(app, IO_ADAPTER_OPTIONS));

  // Runs onModuleDestroy/onApplicationShutdown on SIGTERM, e.g. when Docker stops
  // the container, so connections can close cleanly.
  app.enableShutdownHooks();
}

/** The OpenAPI document of the API: every controller with its Zod schemas. */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Messenger API')
    .setVersion('1.0')
    .build();
  return SwaggerModule.createDocument(app, config, {
    standardSchemaConverter,
  });
}

/**
 * Connects socket.io to Redis, so WebSocket events reach sockets on every
 * backend instance (ADR-0018). Call it after `setupApp()` and before
 * `app.init()` or `app.listen()`; it rejects when Redis is unreachable.
 *
 * Separate from `setupApp()`, which stays synchronous and needs no Redis:
 * the OpenAPI generator and e2e tests without sockets run without it, with
 * Nest's in-memory adapter.
 */
export async function connectWebSockets(app: INestApplication): Promise<void> {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const adapter = new RedisIoAdapter(app, {
    host: config.get('REDIS_HOST', { infer: true }),
    port: config.get('REDIS_PORT', { infer: true }),
    db: config.get('REDIS_DB', { infer: true }),
    key: config.get('REDIS_SOCKET_IO_KEY', { infer: true }),
  });
  await adapter.connectToRedis();
  app.useWebSocketAdapter(adapter);
}
