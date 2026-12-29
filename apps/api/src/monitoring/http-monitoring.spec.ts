import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { monitorHttp } from './http-monitoring.js';
import { MetricsService } from './metrics.service.js';
import { operations } from './request-context.js';

describe('HTTP monitoring', () => {
  it('counts the first burst across routes from zero, excluding probes', async () => {
    const metrics = new MetricsService();
    const log = vi.spyOn(Logger, 'log').mockImplementation(() => {});
    function respond(path: string, statusCode: number) {
      const req = { method: 'GET', route: { path } } as Request;
      const res = Object.assign(new EventEmitter(), {
        setHeader: vi.fn(),
        writableFinished: true,
        statusCode,
      });
      monitorHttp(metrics, 0)(req, res as unknown as Response, () => {
        res.emit('finish');
      });
    }
    try {
      const before = await metrics.registry.metrics();
      expect(before).toContain(
        'http_application_responses_total{result="5xx"} 0',
      );
      expect(before).toContain(
        'http_application_responses_total{result="other"} 0',
      );
      respond('/api/ready', 503);
      respond('/api/health/', 200);
      for (let i = 0; i < 17; i++) respond('/api/items', 200);
      for (let i = 0; i < 3; i++) respond('/api/items/:id', 500);
      const after = await metrics.registry.metrics();
      expect(after).toContain(
        'http_application_responses_total{result="5xx"} 3',
      );
      expect(after).toContain(
        'http_application_responses_total{result="other"} 17',
      );
    } finally {
      log.mockRestore();
    }
  });

  it('moves an active request to its template and counts an abort only once', async () => {
    const metrics = new MetricsService();
    const req = { method: 'GET', route: { path: '/items/:id' } } as Request;
    const res = Object.assign(new EventEmitter(), { setHeader: vi.fn() });
    monitorHttp(metrics, 0)(req, res as unknown as Response, () => {
      operations.getStore()?.setRoute?.('/items/:id');
    });
    const text = await metrics.registry.metrics();
    expect(text).toContain(
      'http_requests_active{method="GET",route="/items/:id"} 1',
    );
    expect(text).toContain(
      'http_requests_active{method="GET",route="unmatched"} 0',
    );
    res.emit('close');
    res.emit('finish');
    const finished = await metrics.registry.metrics();
    expect(finished).toContain(
      'http_application_responses_total{result="other"} 0',
    );
    expect(finished).toContain(
      'http_requests_active{method="GET",route="/items/:id"} 0',
    );
    expect(finished).toContain(
      'http_requests_total{method="GET",route="/items/:id",status_class="aborted"} 1',
    );
    expect(finished).toContain(
      'http_request_duration_seconds_count{method="GET",route="/items/:id"} 1',
    );
  });
});
