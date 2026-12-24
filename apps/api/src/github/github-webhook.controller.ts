import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import type { Request } from 'express';
import { GithubWebhooksService } from './github-webhooks.service.js';

function headerString(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * GitHub App webhook endpoint (KAN-140, ADR-0027): public, authenticated only
 * by the HMAC-SHA256 signature over the raw request body, never by a session.
 * Internal to GitHub; hidden from the frontend OpenAPI contract.
 */
@Controller('github/webhooks')
export class GithubWebhookController {
  constructor(private readonly webhooks: GithubWebhooksService) {}

  @Post()
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async receive(@Req() request: RawBodyRequest<Request>): Promise<void> {
    await this.webhooks.handle({
      signature: headerString(request.headers['x-hub-signature-256']),
      deliveryId: headerString(request.headers['x-github-delivery']),
      event: headerString(request.headers['x-github-event']),
      rawBody: request.rawBody,
    });
  }
}
