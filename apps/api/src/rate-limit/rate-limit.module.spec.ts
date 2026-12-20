import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { describe, expect, it, vi } from 'vitest';
import { RateLimitModule } from './rate-limit.module.js';
import {
  DEFAULT_RATE_LIMIT_NAMESPACE,
  RATE_LIMIT_SETTINGS,
} from './rate-limit.settings.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

async function compileModule(rateLimitEnabled: boolean) {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        skipProcessEnv: true,
        load: [
          () => ({
            REDIS_HOST: '127.0.0.1',
            REDIS_PORT: 6379,
            REDIS_DB: 0,
            RATE_LIMIT_ENABLED: rateLimitEnabled,
          }),
        ],
      }),
      RateLimitModule,
    ],
  }).compile();
}

describe('RateLimitModule', () => {
  it('provides RedisThrottlerStorage as the ThrottlerStorage token', async () => {
    const moduleRef = await compileModule(true);
    try {
      expect(moduleRef.get(ThrottlerStorage)).toBeInstanceOf(
        RedisThrottlerStorage,
      );
      expect(moduleRef.get(RATE_LIMIT_SETTINGS)).toEqual({
        enabled: true,
        namespace: DEFAULT_RATE_LIMIT_NAMESPACE,
      });
    } finally {
      await moduleRef.close();
    }
  });

  it('reads RATE_LIMIT_ENABLED from ConfigService', async () => {
    const moduleRef = await compileModule(false);
    try {
      expect(moduleRef.get(RATE_LIMIT_SETTINGS)).toEqual({
        enabled: false,
        namespace: DEFAULT_RATE_LIMIT_NAMESPACE,
      });
    } finally {
      await moduleRef.close();
    }
  });

  it('calls onApplicationShutdown on the storage when the module closes', async () => {
    const moduleRef = await compileModule(true);
    const storage = moduleRef.get(ThrottlerStorage);
    const shutdown = vi.spyOn(storage, 'onApplicationShutdown');

    await moduleRef.close();

    expect(shutdown).toHaveBeenCalledOnce();
  });
});
