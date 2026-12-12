import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import { ReadinessService } from './../src/health/readiness.service.js';

describe('Health (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    setupApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /api/health answers that the app is up', async () => {
    await request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('GET /api/ready checks real PostgreSQL and Redis without a session', async () => {
    await request(app.getHttpServer())
      .get('/api/ready')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('answers 503 without dependency details while liveness stays up', async () => {
    vi.spyOn(app.get(ReadinessService), 'check').mockResolvedValue(false);
    await request(app.getHttpServer())
      .get('/api/ready')
      .expect(503)
      .expect({ status: 'unavailable' });
    await request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect({ status: 'ok' });
  });
});
