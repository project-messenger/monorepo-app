import {
  Injectable,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { finalize, tap } from 'rxjs';
import { OperationLog } from './application-logger.js';
import { MetricsService } from './metrics.service.js';
import { operations, requestId, type Operation } from './request-context.js';

@Injectable()
export class WebSocketMetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const event = context.switchToWs().getPattern();
    const operation: Operation = {
      module: context.getClass().name,
      operation: event,
      requestId: requestId(),
    };
    const started = performance.now();
    return operations.run(operation, () =>
      next.handle().pipe(
        tap({
          next(ack: unknown) {
            if (
              ack &&
              typeof ack === 'object' &&
              'ok' in ack &&
              ack.ok === false
            ) {
              operation.result =
                'error' in ack && ack.error === 'unavailable'
                  ? 'error'
                  : 'rejected';
            }
          },
          error() {
            operation.result = 'error';
          },
        }),
        finalize(() => {
          const durationMs = performance.now() - started;
          const result = operation.result ?? 'ok';
          this.metrics.events.inc({ event, result });
          this.metrics.eventDuration.observe({ event }, durationMs / 1000);
          operations.run(operation, () =>
            Logger.log(
              new OperationLog({
                result,
                durationMs: Math.round(durationMs),
              }),
              operation.module,
            ),
          );
        }),
      ),
    );
  }
}
