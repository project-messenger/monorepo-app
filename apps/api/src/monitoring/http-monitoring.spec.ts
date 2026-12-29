import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { monitorHttp } from './http-monitoring.js';
import { MetricsService } from './metrics.service.js';
import { operations } from './request-context.js';

describe('HTTP monitoring', () => {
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
