import { Injectable } from '@nestjs/common';
import type { HealthStatus } from './health.schema.js';

@Injectable()
export class HealthService {
  // Only says the process is up and answers HTTP. Database and Redis checks are
  // available separately at /api/ready.
  check(): HealthStatus {
    return { status: 'ok' };
  }
}
