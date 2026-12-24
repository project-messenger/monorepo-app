import { describe, expect, it, vi } from 'vitest';
import {
  CONSUME_GITHUB_LINK_STATE_SCRIPT,
  CONSUME_GITHUB_OAUTH_STATE_SCRIPT,
  GITHUB_LINK_OAUTH_STATE_KEY_PREFIX,
  GITHUB_OAUTH_STATE_KEY_PREFIX,
  GithubOAuthStateStore,
  SAVE_GITHUB_LINK_STATE_SCRIPT,
  SAVE_GITHUB_OAUTH_STATE_SCRIPT,
  githubLinkOAuthStateKey,
  githubOAuthStateKey,
  type GithubOAuthStateLogger,
  type GithubOAuthStateRedisClient,
} from './github-oauth-state.store.js';

type EvalOptions = { keys: string[]; arguments: string[] };

class FakeRedisClient implements GithubOAuthStateRedisClient {
  isOpen = false;
  isReady = false;
  readonly values = new Map<string, string>();
  connectImpl: () => Promise<unknown> = async () => {
    this.isOpen = true;
    this.isReady = true;
  };
  closeImpl: () => Promise<void> = async () => {
    this.isOpen = false;
    this.isReady = false;
  };
  evalImpl: (script: string, options: EvalOptions) => Promise<unknown> = async (
    script,
    options,
  ) => {
    if (script === SAVE_GITHUB_OAUTH_STATE_SCRIPT) {
      this.values.set(options.keys[0], options.arguments[0]);
      return 1;
    }
    if (script === CONSUME_GITHUB_OAUTH_STATE_SCRIPT) {
      return this.values.delete(options.keys[0]) ? 1 : 0;
    }
    if (script === SAVE_GITHUB_LINK_STATE_SCRIPT) {
      this.values.set(options.keys[0], options.arguments[1]);
      return 1;
    }
    if (script === CONSUME_GITHUB_LINK_STATE_SCRIPT) {
      if (this.values.get(options.keys[0]) !== options.arguments[0]) return 0;
      this.values.delete(options.keys[0]);
      return 1;
    }
    throw new Error('Unexpected script');
  };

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

const STATE = 'a'.repeat(43);

function setup(options: { warningIntervalMs?: number } = {}) {
  const clients: FakeRedisClient[] = [];
  const factory = vi.fn(() => {
    const client = new FakeRedisClient();
    clients.push(client);
    return client;
  });
  const logger: GithubOAuthStateLogger = { warn: vi.fn() };
  const store = new GithubOAuthStateStore(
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
  return { store, factory, clients, logger };
}

describe('GithubOAuthStateStore', () => {
  it('creates no Redis client before the first save or consume', () => {
    const { store, factory } = setup();

    expect(factory).not.toHaveBeenCalled();
    expect(store).toBeDefined();
  });

  it('saves the state under its hash with the TTL and consumes it exactly once', async () => {
    const { store, factory, clients } = setup();

    await expect(store.save(STATE, 600_000)).resolves.toBe(true);
    expect(factory).toHaveBeenCalledWith({
      host: 'redis.test',
      port: 6380,
      db: 2,
      connectTimeoutMs: 20,
    });
    const client = clients[0];
    expect(client.connect).toHaveBeenCalledOnce();

    const key = githubOAuthStateKey(STATE);
    expect(key).toMatch(
      new RegExp(`^${GITHUB_OAUTH_STATE_KEY_PREFIX}[0-9a-f]{64}$`),
    );
    expect(key).not.toContain(STATE);
    expect(client.eval).toHaveBeenCalledWith(SAVE_GITHUB_OAUTH_STATE_SCRIPT, {
      keys: [key],
      arguments: ['600000'],
    });

    await expect(store.consume(STATE)).resolves.toBe(true);
    await expect(store.consume(STATE)).resolves.toBe(false);
    expect(client.eval).toHaveBeenLastCalledWith(
      CONSUME_GITHUB_OAUTH_STATE_SCRIPT,
      { keys: [key], arguments: [] },
    );
  });

  it('binds a link state to the user who started it and consumes it once', async () => {
    const { store } = setup();
    const user = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
    const other = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';

    await expect(store.saveLink(STATE, user, 600_000)).resolves.toBe(true);
    const key = githubLinkOAuthStateKey(STATE);
    expect(key).toMatch(
      new RegExp(`^${GITHUB_LINK_OAUTH_STATE_KEY_PREFIX}[0-9a-f]{64}$`),
    );
    expect(key).not.toContain(STATE);
    await expect(store.consumeLink(STATE, other)).resolves.toBe(false);
    await expect(store.consumeLink(STATE, user)).resolves.toBe(true);
    await expect(store.consumeLink(STATE, user)).resolves.toBe(false);
  });

  it('fails closed when connecting fails, warns without the state and retries later', async () => {
    const { store, factory, logger } = setup();
    const broken = new FakeRedisClient();
    broken.connectImpl = async () => {
      throw new Error(`connect failed for ${STATE}`);
    };
    const healthy = new FakeRedisClient();
    factory.mockReturnValueOnce(broken).mockReturnValueOnce(healthy);

    await expect(store.save(STATE, 600_000)).resolves.toBe(false);
    expect(broken.destroy).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Redis GitHub OAuth state save failed'),
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      STATE,
    );

    await expect(store.save(STATE, 600_000)).resolves.toBe(true);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(healthy.connect).toHaveBeenCalledOnce();
    await expect(store.consume(STATE)).resolves.toBe(true);
  });

  it('fails closed when EVAL fails or times out and destroys the client', async () => {
    const logger: GithubOAuthStateLogger = { warn: vi.fn() };
    const failing = new FakeRedisClient();
    failing.evalImpl = async () => {
      throw new Error(`redis failed ${STATE}`);
    };
    const hanging = new FakeRedisClient();
    hanging.evalImpl = () => new Promise(() => undefined);
    const factory = vi
      .fn()
      .mockReturnValueOnce(failing)
      .mockReturnValueOnce(hanging);
    const custom = new GithubOAuthStateStore(
      {
        host: 'redis.test',
        port: 6380,
        db: 2,
        connectTimeoutMs: 20,
        commandTimeoutMs: 20,
        createRedisClient: factory,
      },
      logger,
    );

    await expect(custom.consume(STATE)).resolves.toBe(false);
    expect(failing.destroy).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      STATE,
    );

    await expect(custom.save(STATE, 600_000)).resolves.toBe(false);
    expect(hanging.destroy).toHaveBeenCalled();
  });

  it('shares one in-flight connection between concurrent operations', async () => {
    const { store, factory } = setup();
    const client = new FakeRedisClient();
    let releaseConnect!: () => void;
    client.connectImpl = () =>
      new Promise<void>((resolve) => {
        releaseConnect = () => {
          client.isOpen = true;
          client.isReady = true;
          resolve();
        };
      });
    factory.mockReturnValueOnce(client);

    const first = store.save(STATE, 600_000);
    const second = store.save('b'.repeat(43), 600_000);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(client.connect).toHaveBeenCalledOnce();

    releaseConnect();
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(client.eval).toHaveBeenCalledTimes(2);
  });

  it('fails closed when connecting times out and destroys the client', async () => {
    const { store, factory } = setup();
    const hanging = new FakeRedisClient();
    hanging.connectImpl = () => new Promise(() => undefined);
    const healthy = new FakeRedisClient();
    factory.mockReturnValueOnce(hanging).mockReturnValueOnce(healthy);

    await expect(store.save(STATE, 600_000)).resolves.toBe(false);
    expect(hanging.destroy).toHaveBeenCalled();

    await expect(store.save(STATE, 600_000)).resolves.toBe(true);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(healthy.connect).toHaveBeenCalledOnce();
  });

  it('destroys a client whose connect is still pending on shutdown', async () => {
    const { store, factory } = setup();
    const pending = new FakeRedisClient();
    pending.connectImpl = () => new Promise(() => undefined);
    factory.mockReturnValueOnce(pending);

    const saved = store.save(STATE, 600_000);
    await store.onApplicationShutdown();

    expect(pending.destroy).toHaveBeenCalled();
    await expect(saved).resolves.toBe(false);
  });

  it('closes the client on shutdown and destroys it when close hangs', async () => {
    const { store, clients } = setup();
    await store.save(STATE, 600_000);
    const created = clients[0];

    expect(created.connect).toHaveBeenCalled();
    await store.onApplicationShutdown();
    expect(created.close).toHaveBeenCalledOnce();

    const hanging = new FakeRedisClient();
    const factory = vi.fn().mockReturnValueOnce(hanging);
    const timed = new GithubOAuthStateStore(
      {
        host: 'redis.test',
        port: 6380,
        db: 2,
        connectTimeoutMs: 20,
        createRedisClient: factory,
      },
      { warn: vi.fn() },
    );
    await timed.save(STATE, 600_000);
    hanging.closeImpl = () => new Promise(() => undefined);
    await timed.onApplicationShutdown();
    expect(hanging.destroy).toHaveBeenCalled();
  });

  it('warns at most once per warning interval', async () => {
    const { store, clients, logger } = setup();
    await store.save(STATE, 600_000);
    const client = clients[0];
    client.evalImpl = async () => {
      throw new Error('down');
    };

    await expect(store.consume(STATE)).resolves.toBe(false);
    await expect(store.consume(STATE)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
