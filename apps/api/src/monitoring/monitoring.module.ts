import { createServer } from 'node:http';
import { once } from 'node:events';
import { Module, type OnModuleDestroy } from '@nestjs/common';
import { MetricsService } from './metrics.service.js';

@Module({ providers: [MetricsService], exports: [MetricsService] })
export class MonitoringModule implements OnModuleDestroy {
  constructor(private readonly metrics: MetricsService) {}

  private readonly server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    const { registry } = this.metrics;
    void registry.metrics().then(
      (body) =>
        res.writeHead(200, { 'Content-Type': registry.contentType }).end(body),
      () => res.writeHead(500).end(),
    );
  });

  async listen(port: number) {
    this.server.listen(port);
    await once(this.server, 'listening');
    return this.server.address();
  }

  async onModuleDestroy() {
    if (this.server.listening) {
      this.server.close();
      await once(this.server, 'close');
    }
  }
}
