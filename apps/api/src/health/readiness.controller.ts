import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiOkResponse, ApiServiceUnavailableResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { HealthStatusSchema, type HealthStatus } from './health.schema.js';
import { ReadinessService } from './readiness.service.js';

export const UnavailableStatusSchema = z
  .object({ status: z.literal('unavailable') })
  .meta({ id: 'UnavailableStatus' });

@Public()
@Controller('ready')
export class ReadinessController {
  constructor(private readonly readiness: ReadinessService) {}

  @Get()
  @ApiOkResponse({ standardSchema: HealthStatusSchema })
  @ApiServiceUnavailableResponse({ standardSchema: UnavailableStatusSchema })
  async check(): Promise<HealthStatus> {
    if (!(await this.readiness.check())) {
      throw new ServiceUnavailableException({ status: 'unavailable' });
    }
    return { status: 'ok' };
  }
}
