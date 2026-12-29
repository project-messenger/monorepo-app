import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { HealthService } from '../src/health/health.service.js';
import { ApplicationLogger } from '../src/monitoring/application-logger.js';
import { MetricsService } from '../src/monitoring/metrics.service.js';
import { MonitoringModule } from '../src/monitoring/monitoring.module.js';

describe('API monitoring', () => {
  let app: INestApplication<Server>;
  const http = () => request(app.getHttpServer());
  const metrics = () => app.get(MetricsService).registry.metrics();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<INestApplication<Server>>();
    setupApp(app);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('only serves metrics on the separate listener', async () => {
    await http().get('/metrics').expect(404);
    await http().get('/api/metrics').expect(404);
    const address = await app.get(MonitoringModule).listen(0);
    if (!address || typeof address === 'string')
      throw new Error('Expected TCP');
    const internal = request('http://127.0.0.1:' + address.port);
    await internal.get('/metrics').expect(200, /http_requests_total/);
    await internal.post('/metrics').expect(404);
    await internal.get('/').expect(404);
  });

  it('uses templates even for guard errors and counts early failures once', async () => {
    await http().get('/api/workspaces/private-value').expect(401);
    await http().post('/api/auth/login').type('json').send('{').expect(400);
    await http()
      .post('/api/auth/login')
      .set('Origin', 'https://other.example')
      .expect(403);
    await http().get('/private-value?token=private-value').expect(404);
    const text = await metrics();
    expect(text).not.toContain('private-value');
    expect(text).toContain('route="/api/workspaces/:');
    expect(text).toContain(
      'http_requests_total{method="POST",route="unmatched",status_class="4xx"} 2',
    );
    expect(text).not.toMatch(/http_requests_active\{.*\} [1-9]/);
  });

  it('links an exception and response, ignores spoofed IDs and keeps secrets out', async () => {
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    app.useLogger(new ApplicationLogger());
    try {
      vi.spyOn(app.get(HealthService), 'check').mockImplementationOnce(() => {
        throw new Error('secret SQL params: user@example.org');
      });
      const supplied = 'a'.repeat(32);
      const [failure, success] = await Promise.all([
        http()
          .get('/api/health?code=secret')
          .set('X-Request-ID', supplied)
          .expect(500),
        http().get('/api/health').expect(200),
      ]);
      const id = failure.headers['x-request-id'] as string;
      expect(id).toMatch(/^[a-f0-9]{32}$/);
      expect(id).not.toBe(supplied);
      expect(success.headers['x-request-id']).not.toBe(id);
      const lines = output.mock.calls.map(([line]) => String(line));
      expect(lines.join('')).not.toMatch(/secret|user@example.org/);
      const related = lines.filter((line) => line.includes(id));
      expect(related).toHaveLength(2);
      for (const line of related) {
        expect(JSON.parse(line)).toMatchObject({
          method: 'GET',
          route: '/api/health',
        });
      }
      expect(related.join('')).toContain('"level":"error"');
      expect(related.join('')).toContain(
        '"module":"HealthController","operation":"check"',
      );
      expect(await metrics()).toContain(
        'route="/api/health",status_class="5xx"} 1',
      );
    } finally {
      app.useLogger(false);
      vi.restoreAllMocks();
    }
  });
});
