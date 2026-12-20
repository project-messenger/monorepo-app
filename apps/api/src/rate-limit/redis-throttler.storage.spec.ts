import { describe, expect, it, vi } from 'vitest';
import {
  createRedisClient,
  FAIL_OPEN_RECORD,
  INCREMENT_WINDOW_SCRIPT,
  RedisThrottlerStorage,
  type RateLimitRedisClient,
  type RateLimitWarningLogger,
} from './redis-throttler.storage.js';

type EvalOptions = { keys: string[]; arguments: string[] };

class FakeRedisClient implements RateLimitRedisClient {
  isOpen = false;
  isReady = false;
  connectImpl: () => Promise<unknown> = async () => {
    this.isOpen = true;
    this.isReady = true;
  };
  closeImpl: () => Promise<void> = async () => {
    this.isOpen = false;
    this.isReady = false;
  };
  evalImpl: (script: string, options: EvalOptions) => Promise<unknown> =
    async () => [1, 1_000];

  connect = vi.fn(() => this.connectImpl());
  close = vi.fn(() => this.closeImpl());
  destroy = vi.fn(() => {
    this.isOpen = false;
    this.isReady = false;
  });
  on = vi.fn((_event: 'error', _listener: (error: unknown) => void) => this);
  eval = vi.fn((script: string, options: EvalOptions) =>
    this.evalImpl(script, options),
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(options: { warningIntervalMs?: number } = {}) {
  const factory = vi.fn(() => new FakeRedisClient());
  const logger: RateLimitWarningLogger = { warn: vi.fn() };
  const storage = new RedisThrottlerStorage(
    {
      host: 'redis.test',
      port: 6380,
      db: 2,
      connectTimeoutMs: 20,
      commandTimeoutMs: 20,
      warningIntervalMs: options.warningIntervalMs ?? 60_000,
      createRedisClient: factory,
    },
    logger,
  );
  return { storage, factory, logger };
}

describe('RedisThrottlerStorage', () => {
  it('creates no Redis client before the first increment', () => {
    const { storage, factory } = setup();

    expect(factory).not.toHaveBeenCalled();
    expect(storage).toBeDefined();
  });

  it('connects lazily and runs the atomic fixed-window script', async () => {
    const { storage, factory } = setup();
    const client = new FakeRedisClient();
    client.evalImpl = async () => [1, 14_444];
    factory.mockReturnValueOnce(client);

    const record = await storage.increment(
      'ratelimit:ns:login:ip:hash',
      900_000,
      30,
      900_000,
      'login',
    );

    expect(record).toEqual({
      totalHits: 1,
      timeToExpire: 15,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(factory).toHaveBeenCalledWith({
      host: 'redis.test',
      port: 6380,
      db: 2,
      connectTimeoutMs: 20,
    });
    expect(client.connect).toHaveBeenCalledOnce();
    expect(client.eval).toHaveBeenCalledWith(INCREMENT_WINDOW_SCRIPT, {
      keys: ['ratelimit:ns:login:ip:hash'],
      arguments: ['900000'],
    });
  });

  it('sets the TTL only on the first hit or when it is missing (pttl < 0)', async () => {
    const { storage, factory } = setup();
    const client = new FakeRedisClient();
    factory.mockReturnValueOnce(client);

    await storage.increment('k', 1_234, 1, 1_234, 'login');

    expect(client.eval.mock.calls[0]?.[0]).toBe(INCREMENT_WINDOW_SCRIPT);
    expect(INCREMENT_WINDOW_SCRIPT).toContain('if count == 1 or pttl < 0 then');
    expect(INCREMENT_WINDOW_SCRIPT).toContain(
      "redis.call('PEXPIRE', KEYS[1], ARGV[1])",
    );
  });

  it('allows exactly the limit and blocks above it, rounding the reset up', async () => {
    const { storage, factory } = setup();
    const client = new FakeRedisClient();
    client.evalImpl = async () => [3, 1_001];
    factory.mockReturnValueOnce(client);

    await expect(
      storage.increment('k', 10_000, 3, 10_000, 'login'),
    ).resolves.toEqual({
      totalHits: 3,
      timeToExpire: 2,
      isBlocked: false,
      timeToBlockExpire: 0,
    });

    client.evalImpl = async () => [4, 1_200];
    await expect(
      storage.increment('k', 10_000, 3, 10_000, 'login'),
    ).resolves.toEqual({
      totalHits: 4,
      timeToExpire: 2,
      isBlocked: true,
      timeToBlockExpire: 2,
    });
  });

  it('shares one connection between concurrent first requests', async () => {
    const { storage, factory } = setup();
    const client = new FakeRedisClient();
    const connected = deferred<void>();
    client.connectImpl = async () => {
      await connected.promise;
      client.isOpen = true;
      client.isReady = true;
    };
    factory.mockReturnValueOnce(client);

    const first = storage.increment('a', 1_000, 5, 1_000, 'login');
    const second = storage.increment('b', 1_000, 5, 1_000, 'login');
    connected.resolve();

    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(factory).toHaveBeenCalledOnce();
    expect(client.connect).toHaveBeenCalledOnce();
    expect(client.eval).toHaveBeenCalledTimes(2);
  });

  it('fails open when connecting fails, warns without sensitive data and retries next time', async () => {
    const { storage, factory, logger } = setup();
    const broken = new FakeRedisClient();
    const caught = new Error(
      'connect ECONNREFUSED 203.0.113.7 ann@example.test',
    );
    caught.name = 'AggregateError';
    broken.connectImpl = async () => {
      throw caught;
    };
    const healthy = new FakeRedisClient();
    factory.mockReturnValueOnce(broken).mockReturnValueOnce(healthy);

    await expect(
      storage.increment(
        'ratelimit:ns:login:email:ann@example.test',
        1_000,
        5,
        1_000,
        'login',
      ),
    ).resolves.toEqual(FAIL_OPEN_RECORD);
    expect(broken.destroy).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledOnce();
    const message = String(vi.mocked(logger.warn).mock.calls[0]?.[0]);
    expect(message).toContain('AggregateError');
    expect(message).not.toContain('ann@example.test');
    expect(message).not.toContain('203.0.113.7');
    expect(message).not.toContain('ratelimit:');

    await expect(
      storage.increment('k', 1_000, 5, 1_000, 'login'),
    ).resolves.toMatchObject({ totalHits: 1 });
    expect(factory).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('fails open and destroys the client when EVAL fails', async () => {
    const { storage, factory, logger } = setup();
    const client = new FakeRedisClient();
    client.evalImpl = async () => {
      throw new Error('READONLY secret-key');
    };
    factory.mockReturnValueOnce(client);

    await expect(
      storage.increment('secret-key', 1_000, 5, 1_000, 'login'),
    ).resolves.toEqual(FAIL_OPEN_RECORD);
    expect(client.destroy).toHaveBeenCalledOnce();
    expect(client.close).not.toHaveBeenCalled();
    expect(client.isOpen).toBe(false);
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(String(vi.mocked(logger.warn).mock.calls[0]?.[0])).not.toContain(
      'secret-key',
    );
  });

  it('fails open when the connection hangs', async () => {
    const { storage, factory } = setup();
    const hanging = new FakeRedisClient();
    hanging.connectImpl = () => new Promise(() => undefined);
    factory.mockReturnValueOnce(hanging);

    await expect(
      storage.increment('k', 1_000, 5, 1_000, 'login'),
    ).resolves.toEqual(FAIL_OPEN_RECORD);
    expect(hanging.destroy).toHaveBeenCalled();
  });

  it('fails open and destroys the client when the command hangs', async () => {
    const { storage, factory, logger } = setup();
    const slow = new FakeRedisClient();
    slow.evalImpl = () => new Promise(() => undefined);
    factory.mockReturnValueOnce(slow);

    await expect(
      storage.increment('k', 1_000, 5, 1_000, 'login'),
    ).resolves.toEqual(FAIL_OPEN_RECORD);
    expect(slow.destroy).toHaveBeenCalledOnce();
    expect(slow.close).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      'Redis rate limit check failed (RedisCommandTimeoutError); allowing the request',
    );
  });

  it('fails open on an unexpected Redis reply', async () => {
    const { storage, factory, logger } = setup();
    const client = new FakeRedisClient();
    client.evalImpl = async () => 'oops';
    factory.mockReturnValueOnce(client);

    await expect(
      storage.increment('k', 1_000, 5, 1_000, 'login'),
    ).resolves.toEqual(FAIL_OPEN_RECORD);
    expect(logger.warn).toHaveBeenCalledWith(
      'Redis rate limit check failed (Error); allowing the request',
    );
  });

  it('logs at most one warning per interval', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    try {
      const { storage, factory, logger } = setup({
        warningIntervalMs: 60_000,
      });
      const broken = new FakeRedisClient();
      broken.connectImpl = async () => {
        throw new Error('down');
      };
      factory.mockReturnValue(broken);

      await storage.increment('k', 1_000, 5, 1_000, 'login');
      await storage.increment('k', 1_000, 5, 1_000, 'login');
      expect(logger.warn).toHaveBeenCalledOnce();

      now.mockReturnValue(70_000);
      await storage.increment('k', 1_000, 5, 1_000, 'login');
      expect(logger.warn).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it('closes the open client on shutdown and is idempotent', async () => {
    const { storage, factory } = setup();
    const client = new FakeRedisClient();
    factory.mockReturnValueOnce(client);
    await storage.increment('k', 1_000, 5, 1_000, 'login');
    expect(client.isOpen).toBe(true);

    await storage.onApplicationShutdown();
    expect(client.close).toHaveBeenCalledOnce();
    expect(client.isOpen).toBe(false);

    await storage.onApplicationShutdown();
    expect(client.close).toHaveBeenCalledOnce();
  });

  it('shuts down without a client and destroys when close fails', async () => {
    const unused = setup();
    await expect(
      unused.storage.onApplicationShutdown(),
    ).resolves.toBeUndefined();
    expect(unused.factory).not.toHaveBeenCalled();

    const { storage, factory } = setup();
    const client = new FakeRedisClient();
    client.closeImpl = async () => {
      throw new Error('close failed');
    };
    factory.mockReturnValueOnce(client);
    await storage.increment('k', 1_000, 5, 1_000, 'login');

    await expect(storage.onApplicationShutdown()).resolves.toBeUndefined();
    expect(client.destroy).toHaveBeenCalled();
  });

  it('destroys the client when shutdown close hangs', async () => {
    const { storage, factory } = setup();
    const client = new FakeRedisClient();
    client.closeImpl = () => new Promise(() => undefined);
    factory.mockReturnValueOnce(client);
    await storage.increment('k', 1_000, 5, 1_000, 'login');

    await expect(storage.onApplicationShutdown()).resolves.toBeUndefined();
    expect(client.close).toHaveBeenCalledOnce();
    expect(client.destroy).toHaveBeenCalledOnce();
  });
});

describe('createRedisClient', () => {
  it('creates a lazy, unconnected client with an error listener', () => {
    const messages: string[] = [];
    const client = createRedisClient(
      { host: '127.0.0.1', port: 6379, db: 0, connectTimeoutMs: 100 },
      (message) => messages.push(message),
    );

    try {
      expect(client.isOpen).toBe(false);
      expect(client.listenerCount('error')).toBeGreaterThan(0);
      const emitter = client as unknown as {
        emit(event: string, ...args: unknown[]): boolean;
      };
      emitter.emit('error', new Error('secret ann@example.test'));
      expect(messages).toEqual(['Redis rate limit connection error (Error)']);
      expect(messages[0]).not.toContain('ann@example.test');
    } finally {
      client.destroy();
    }
  });
});
