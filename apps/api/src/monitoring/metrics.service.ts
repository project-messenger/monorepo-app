import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry } from 'prom-client';

const buckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  private readonly registers = [this.registry];
  readonly requests = new Counter({
    name: 'http_requests_total',
    help: 'HTTP requests by response class',
    labelNames: ['method', 'route', 'status_class'] as const,
    registers: this.registers,
  });
  readonly responses = new Counter({
    name: 'http_application_responses_total',
    help: 'Completed HTTP responses excluding health and readiness probes',
    labelNames: ['result'] as const,
    registers: this.registers,
  });
  readonly active = new Gauge({
    name: 'http_requests_active',
    help: 'HTTP requests in progress',
    labelNames: ['method', 'route'] as const,
    registers: this.registers,
  });
  readonly duration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration',
    labelNames: ['method', 'route'] as const,
    buckets,
    registers: this.registers,
  });
  readonly sockets = new Gauge({
    name: 'websocket_connections_active',
    help: 'Connected sockets',
    registers: this.registers,
  });
  readonly connections = new Counter({
    name: 'websocket_connections_total',
    help: 'Accepted sockets',
    registers: this.registers,
  });
  readonly disconnections = new Counter({
    name: 'websocket_disconnections_total',
    help: 'Disconnected sockets',
    registers: this.registers,
  });
  readonly handshakeErrors = new Counter({
    name: 'websocket_handshake_errors_total',
    help: 'Rejected socket handshakes',
    labelNames: ['reason'] as const,
    registers: this.registers,
  });
  readonly events = new Counter({
    name: 'websocket_events_total',
    help: 'Incoming Socket.IO events by outcome',
    labelNames: ['event', 'result'] as const,
    registers: this.registers,
  });
  readonly eventDuration = new Histogram({
    name: 'websocket_event_duration_seconds',
    help: 'Socket.IO handler duration',
    labelNames: ['event'] as const,
    buckets,
    registers: this.registers,
  });

  constructor() {
    // Give Prometheus a baseline before the first burst, even on a new route.
    this.responses.inc({ result: '5xx' }, 0);
    this.responses.inc({ result: 'other' }, 0);
  }
}
