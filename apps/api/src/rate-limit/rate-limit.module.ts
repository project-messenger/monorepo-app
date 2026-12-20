import { Global, Module, type Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Env } from '../config/env.schema.js';
import { RateLimitGuard } from './rate-limit.guard.js';
import {
  DEFAULT_RATE_LIMIT_NAMESPACE,
  RATE_LIMIT_SETTINGS,
  type RateLimitSettings,
} from './rate-limit.settings.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

const settingsProvider: Provider = {
  provide: RATE_LIMIT_SETTINGS,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): RateLimitSettings => ({
    enabled: config.get('RATE_LIMIT_ENABLED', { infer: true }),
    namespace: DEFAULT_RATE_LIMIT_NAMESPACE,
  }),
};

/**
 * Rate limiting of the public auth routes (KAN-124) on `@nestjs/throttler`:
 * the package's `ThrottlerModule` provides the `ThrottlerStorage` token, and
 * our Redis storage is the implementation behind it. The guard is a global
 * `APP_GUARD` that acts only on routes marked `@RateLimit(policy)`.
 */
@Global()
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [],
        storage: new RedisThrottlerStorage({
          host: config.get('REDIS_HOST', { infer: true }),
          port: config.get('REDIS_PORT', { infer: true }),
          db: config.get('REDIS_DB', { infer: true }),
        }),
      }),
    }),
  ],
  providers: [
    settingsProvider,
    RateLimitGuard,
    { provide: APP_GUARD, useExisting: RateLimitGuard },
  ],
  exports: [RATE_LIMIT_SETTINGS],
})
export class RateLimitModule {}
