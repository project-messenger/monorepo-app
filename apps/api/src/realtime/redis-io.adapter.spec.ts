import type { RedisClientType } from 'redis';
import { logFailedPublishes } from './redis-io.adapter.js';

describe('logFailedPublishes', () => {
  function fakeClient(answer: () => Promise<number>) {
    const client = { publish: vi.fn(answer) };
    const logger = { warn: vi.fn() };
    logFailedPublishes(client as unknown as RedisClientType, logger);
    return { client: client as unknown as RedisClientType, logger };
  }

  it('passes a publish through to Redis', async () => {
    const { client, logger } = fakeClient(() => Promise.resolve(2));

    await expect(client.publish('channel', 'message')).resolves.toBe(2);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs a failed publish instead of rejecting', async () => {
    const { client, logger } = fakeClient(() =>
      Promise.reject(new Error('Socket closed unexpectedly')),
    );

    await expect(client.publish('channel', 'message')).resolves.toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      'Redis publish failed: Socket closed unexpectedly',
    );
  });
});
