import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  type INestApplication,
  Post,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MonitoringModule } from './monitoring/monitoring.module.js';
import { setupApp } from './app.setup.js';
import { RATE_LIMIT_EXPOSED_HEADERS } from './rate-limit/rate-limit.headers.js';

@Controller('ping')
class PingController {
  @Get()
  ping(@Req() req: { ip?: string }): { ip?: string } {
    return { ip: req.ip };
  }

  @Post('echo')
  @HttpCode(HttpStatus.OK)
  echo(@Body() body: unknown): unknown {
    return body;
  }
}

async function createApp(trustProxy: number): Promise<INestApplication> {
  const values: Record<string, unknown> = {
    CORS_ORIGIN: 'http://localhost:3000',
    TRUST_PROXY: trustProxy,
  };
  const config = {
    get: (key: string) => values[key],
  };
  const moduleRef = await Test.createTestingModule({
    imports: [MonitoringModule],
    controllers: [PingController],
    providers: [{ provide: ConfigService, useValue: config }],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication>();
  setupApp(app);
  await app.init();
  return app;
}

describe('setupApp', () => {
  it('passes TRUST_PROXY=0 to Express and ignores X-Forwarded-For', async () => {
    const app = await createApp(0);
    try {
      const withoutHeader = await request(app.getHttpServer())
        .get('/api/ping')
        .expect(200);
      const withHeader = await request(app.getHttpServer())
        .get('/api/ping')
        .set('X-Forwarded-For', '203.0.113.9')
        .expect(200);

      expect(withHeader.body.ip).toBe(withoutHeader.body.ip);
      expect(withHeader.body.ip).not.toBe('203.0.113.9');
    } finally {
      await app.close();
    }
  });

  it('passes TRUST_PROXY=1 to Express and takes the client IP from X-Forwarded-For', async () => {
    const app = await createApp(1);
    try {
      const response = await request(app.getHttpServer())
        .get('/api/ping')
        .set('X-Forwarded-For', '203.0.113.9')
        .expect(200);

      expect(response.body.ip).toBe('203.0.113.9');
    } finally {
      await app.close();
    }
  });

  it('only accepts well-formed request IDs from the configured proxy', async () => {
    const app = await createApp(1);
    try {
      const id = 'a'.repeat(32);
      await request(app.getHttpServer())
        .get('/api/ping')
        .set('X-Request-ID', id)
        .expect('X-Request-ID', id);
      await request(app.getHttpServer())
        .get('/api/ping')
        .set('X-Request-ID', 'bad')
        .expect('X-Request-ID', /^[a-f0-9]{32}$/);
    } finally {
      await app.close();
    }
  });

  it('keeps the default JSON body limit outside the GitHub webhook route', async () => {
    const app = await createApp(0);
    try {
      await request(app.getHttpServer())
        .post('/api/ping/echo')
        .send({ value: 'ok' })
        .expect(200);
      await request(app.getHttpServer())
        .post('/api/ping/echo')
        .send({ value: 'x'.repeat(150_000) })
        .expect(413);
    } finally {
      await app.close();
    }
  });

  it('captures the webhook body only on the exact webhook path', async () => {
    const app = await createApp(0);
    try {
      await request(app.getHttpServer())
        .post('/api/github/webhooks/extra')
        .send({ value: 'x'.repeat(150_000) })
        .expect(413);
    } finally {
      await app.close();
    }
  });

  it('exposes the rate-limit headers through CORS', async () => {
    const app = await createApp(0);
    try {
      const response = await request(app.getHttpServer())
        .get('/api/ping')
        .set('Origin', 'http://localhost:3000')
        .expect(200);
      const exposed = String(response.headers['access-control-expose-headers'])
        .split(',')
        .map((name) => name.trim().toLowerCase());

      expect(exposed).toContain('x-request-id');
      expect(exposed).toEqual(
        expect.arrayContaining(
          RATE_LIMIT_EXPOSED_HEADERS.map((name) => name.toLowerCase()),
        ),
      );
    } finally {
      await app.close();
    }
  });
});
