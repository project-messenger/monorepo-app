import type { ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { MetricsService } from './metrics.service.js';
import { WebSocketMetricsInterceptor } from './websocket-monitoring.js';
import { operations } from './request-context.js';

describe('WebSocketMetricsInterceptor', () => {
  const context = {
    getClass: () => class TestGateway {},
    switchToWs: () => ({ getPattern: () => 'new:event' }),
  } as unknown as ExecutionContext;

  it.each([
    [{ ok: true }, 'ok'],
    [{ ok: false, error: 'invalid_payload' }, 'rejected'],
    [{ ok: false, error: 'unavailable' }, 'error'],
  ] as const)('preserves the ack and counts %s once', async (ack, result) => {
    const metrics = new MetricsService();
    const interceptor = new WebSocketMetricsInterceptor(metrics);
    const response = interceptor.intercept(context, {
      handle: () => {
        expect(operations.getStore()?.operation).toBe('new:event');
        return of(ack);
      },
    });
    expect(await lastValueFrom(response)).toBe(ack);
    const text = await metrics.registry.metrics();
    expect(text).toContain(
      'websocket_events_total{event="new:event",result="' + result + '"} 1',
    );
    expect(text).toContain(
      'websocket_event_duration_seconds_count{event="new:event"} 1',
    );
  });

  it('counts exceptions without swallowing them', async () => {
    const metrics = new MetricsService();
    const interceptor = new WebSocketMetricsInterceptor(metrics);
    const failure = new Error('test');
    const response = interceptor.intercept(context, {
      handle: () => throwError(() => failure),
    });
    await expect(lastValueFrom(response)).rejects.toBe(failure);
    expect(await metrics.registry.metrics()).toContain(
      'websocket_events_total{event="new:event",result="error"} 1',
    );
  });
});
