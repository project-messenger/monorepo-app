import {
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request, RequestHandler } from 'express';
import { OperationLog } from './application-logger.js';
import type { MetricsService } from './metrics.service.js';
import { operations, requestId, type Operation } from './request-context.js';

function routeOf(req: Request): string {
  const path: unknown = req.route?.path;
  return typeof path === 'string' ? path : 'unmatched';
}

export function monitorHttp(
  metrics: MetricsService,
  trustProxy: number,
): RequestHandler {
  return (req, res, next) => {
    const started = performance.now();
    const method = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(req.method)
      ? req.method
      : 'OTHER';
    let route = 'unmatched';
    metrics.active.inc({ method, route });
    const context: Operation = {
      requestId: requestId(trustProxy ? req.get('X-Request-ID') : undefined),
      module: 'HTTP',
      operation: 'request',
      method,
      get route() {
        return routeOf(req);
      },
      setRoute(path) {
        metrics.active.dec({ method, route });
        route = path;
        metrics.active.inc({ method, route });
      },
    };
    res.setHeader('X-Request-ID', context.requestId);
    function finish() {
      res.off('finish', finish);
      res.off('close', finish);
      metrics.active.dec({ method, route });
      // Guards can reject a matched route before the interceptor runs.
      route = routeOf(req);
      const durationMs = performance.now() - started;
      const status = res.writableFinished ? res.statusCode : undefined;
      const status_class = status ? Math.floor(status / 100) + 'xx' : 'aborted';
      metrics.requests.inc({ method, route, status_class });
      if (status && !/^\/api\/(ready|health)\/?$/.test(route)) {
        metrics.responses.inc({
          result: status_class === '5xx' ? '5xx' : 'other',
        });
      }
      metrics.duration.observe({ method, route }, durationMs / 1000);
      operations.run(context, () =>
        Logger.log(
          new OperationLog({
            status,
            durationMs: Math.round(durationMs),
            result: status_class,
          }),
          context.module,
        ),
      );
    }
    res.once('finish', finish);
    res.once('close', finish);
    operations.run(context, next);
  };
}

export class HttpMonitoringInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const operation = operations.getStore();
    if (context.getType() === 'http' && operation) {
      operation.module = context.getClass().name;
      operation.operation = context.getHandler().name;
      operation.setRoute?.(
        routeOf(context.switchToHttp().getRequest<Request>()),
      );
    }
    return next.handle();
  }
}
