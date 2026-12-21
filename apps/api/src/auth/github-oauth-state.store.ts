import { createHash } from 'node:crypto';
import { Logger, type OnApplicationShutdown } from '@nestjs/common';
import { createClient, type RedisClientType } from 'redis';

/** Key prefix of a GitHub OAuth attempt in Redis (seen by operators only). */
export const GITHUB_OAUTH_STATE_KEY_PREFIX = 'auth:github:oauth-state:';
/** Key prefix of a GitHub account-link attempt (KAN-133). */
export const GITHUB_LINK_OAUTH_STATE_KEY_PREFIX =
  'auth:github:link-oauth-state:';

/**
 * Stores one sign-in attempt with a TTL. The value is a fixed marker: the
 * state itself is in the cookie and the key is its SHA-256, so a Redis dump
 * or a slow log never contains a usable state.
 */
export const SAVE_GITHUB_OAUTH_STATE_SCRIPT = `
redis.call('SET', KEYS[1], '1', 'PX', ARGV[1])
return 1
`;

/**
 * Takes the attempt out exactly once: two callbacks with the same state (and
 * even the same copied cookie) cannot both succeed. Returns 1 if it existed.
 */
export const CONSUME_GITHUB_OAUTH_STATE_SCRIPT = `
return redis.call('DEL', KEYS[1])
`;

/** Stores an account-link attempt bound to the user who started it. */
export const SAVE_GITHUB_LINK_STATE_SCRIPT = `
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[1])
return 1
`;

/** Consumes the link attempt only for the same user. */
export const CONSUME_GITHUB_LINK_STATE_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if value == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return 1
end
return 0
`;

export function githubOAuthStateKey(state: string): string {
  const digest = createHash('sha256').update(state, 'utf8').digest('hex');
  return `${GITHUB_OAUTH_STATE_KEY_PREFIX}${digest}`;
}

export function githubLinkOAuthStateKey(state: string): string {
  const digest = createHash('sha256').update(state, 'utf8').digest('hex');
  return `${GITHUB_LINK_OAUTH_STATE_KEY_PREFIX}${digest}`;
}

/** Redis calls the store needs; unit tests substitute a fake client. */
export interface GithubOAuthStateRedisClient {
  readonly isOpen: boolean;
  readonly isReady: boolean;
  connect(): Promise<unknown>;
  close(): Promise<void>;
  destroy(): void;
  on(event: 'error', listener: (error: unknown) => void): unknown;
  eval(
    script: string,
    options: { keys: string[]; arguments: string[] },
  ): Promise<unknown>;
}

export interface GithubOAuthStateRedisClientOptions {
  host: string;
  port: number;
  db: number;
  connectTimeoutMs: number;
}

export type GithubOAuthStateRedisClientFactory = (
  options: GithubOAuthStateRedisClientOptions,
) => GithubOAuthStateRedisClient;

export interface GithubOAuthStateStoreConfig {
  host: string;
  port: number;
  db: number;
  connectTimeoutMs?: number;
  commandTimeoutMs?: number;
  warningIntervalMs?: number;
  /** Unit tests only; production uses createClient() from `redis`. */
  createRedisClient?: GithubOAuthStateRedisClientFactory;
}

export type GithubOAuthStateLogger = Pick<Logger, 'warn'>;

const DEFAULT_CONNECT_TIMEOUT_MS = 1000;
const DEFAULT_COMMAND_TIMEOUT_MS = 1000;
const DEFAULT_WARNING_INTERVAL_MS = 60_000;

class GithubOAuthStateTimeoutError extends Error {
  override readonly name = 'GithubOAuthStateTimeoutError';
}

/**
 * Server-side one-time OAuth state (KAN-56): `start()` saves the state in
 * Redis with the cookie TTL, and the callback consumes it atomically with one
 * `EVAL` script. Unlike rate limiting, a Redis failure or timeout fails
 * closed (denies sign-in): without the attempt record we cannot prove the
 * state is fresh and unused. The state is never passed in keys, arguments or
 * log messages.
 *
 * The client is created lazily on the first callback/start, has bounded
 * timeouts and no background reconnects, like `RedisThrottlerStorage`.
 */
export class GithubOAuthStateStore implements OnApplicationShutdown {
  private client?: GithubOAuthStateRedisClient;
  private connecting?: Promise<GithubOAuthStateRedisClient>;
  private lastWarningAt = Number.NEGATIVE_INFINITY;

  private readonly connectTimeoutMs: number;
  private readonly commandTimeoutMs: number;
  private readonly warningIntervalMs: number;
  private readonly clientFactory: GithubOAuthStateRedisClientFactory;

  constructor(
    private readonly config: GithubOAuthStateStoreConfig,
    private readonly logger: GithubOAuthStateLogger = new Logger(
      GithubOAuthStateStore.name,
    ),
  ) {
    this.connectTimeoutMs =
      config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.commandTimeoutMs =
      config.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    this.warningIntervalMs =
      config.warningIntervalMs ?? DEFAULT_WARNING_INTERVAL_MS;
    this.clientFactory =
      config.createRedisClient ??
      ((options) => createRedisClient(options, (error) => this.warn(error)));
  }

  /** Marks the state as issued for `ttlMs`; `false` when Redis is unavailable. */
  async save(state: string, ttlMs: number): Promise<boolean> {
    return this.run(
      SAVE_GITHUB_OAUTH_STATE_SCRIPT,
      githubOAuthStateKey(state),
      [String(ttlMs)],
      'save',
    );
  }

  /** Returns `true` only for the first callback with this state. */
  async consume(state: string): Promise<boolean> {
    return this.run(
      CONSUME_GITHUB_OAUTH_STATE_SCRIPT,
      githubOAuthStateKey(state),
      [],
      'consume',
    );
  }

  /** Marks a GitHub account-link attempt issued for this user. */
  async saveLink(
    state: string,
    userId: string,
    ttlMs: number,
  ): Promise<boolean> {
    return this.run(
      SAVE_GITHUB_LINK_STATE_SCRIPT,
      githubLinkOAuthStateKey(state),
      [String(ttlMs), userId],
      'save link',
    );
  }

  /** Consumes the link attempt only for the user who started it. */
  async consumeLink(state: string, userId: string): Promise<boolean> {
    return this.run(
      CONSUME_GITHUB_LINK_STATE_SCRIPT,
      githubLinkOAuthStateKey(state),
      [userId],
      'consume link',
    );
  }

  async onApplicationShutdown(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    this.connecting = undefined;
    if (!client) return;
    if (!client.isOpen) {
      this.destroyQuietly(client);
      return;
    }
    try {
      await runWithTimeout(client.close(), this.connectTimeoutMs);
    } catch {
      this.destroyQuietly(client);
    }
  }

  private async run(
    script: string,
    key: string,
    scriptArguments: string[],
    action: string,
  ): Promise<boolean> {
    let client: GithubOAuthStateRedisClient | undefined;
    try {
      client = await this.getClient();
      const reply = await runWithTimeout(
        client.eval(script, {
          keys: [key],
          arguments: scriptArguments,
        }),
        this.commandTimeoutMs,
      );
      return Number(reply) === 1;
    } catch (error) {
      if (client) this.resetClient(client);
      this.warn(
        `Redis GitHub OAuth state ${action} failed (${errorName(error)}); refusing request`,
      );
      return false;
    }
  }

  private getClient(): Promise<GithubOAuthStateRedisClient> {
    if (this.connecting) return this.connecting;
    if (this.client?.isReady) return Promise.resolve(this.client);
    if (this.client) {
      this.destroyQuietly(this.client);
      this.client = undefined;
    }
    const client = this.createClient();
    this.client = client;
    this.connecting = this.connectClient(client);
    return this.connecting;
  }

  private async connectClient(
    client: GithubOAuthStateRedisClient,
  ): Promise<GithubOAuthStateRedisClient> {
    try {
      await runWithTimeout(client.connect(), this.connectTimeoutMs);
      if (!client.isReady) {
        throw new Error('Redis client is not ready');
      }
      if (this.client === client) this.connecting = undefined;
      return client;
    } catch (error) {
      if (this.client === client) {
        this.client = undefined;
        this.connecting = undefined;
      }
      this.destroyQuietly(client);
      throw error;
    }
  }

  private createClient(): GithubOAuthStateRedisClient {
    return this.clientFactory({
      host: this.config.host,
      port: this.config.port,
      db: this.config.db,
      connectTimeoutMs: this.connectTimeoutMs,
    });
  }

  private resetClient(client: GithubOAuthStateRedisClient): void {
    if (this.client === client) {
      this.client = undefined;
      this.connecting = undefined;
    }
    this.destroyQuietly(client);
  }

  private destroyQuietly(client: GithubOAuthStateRedisClient): void {
    try {
      client.destroy();
    } catch {
      // Destroying a dead client must not hide the original failure.
    }
  }

  private warn(message: string): void {
    const now = Date.now();
    if (now - this.lastWarningAt < this.warningIntervalMs) return;
    this.lastWarningAt = now;
    this.logger.warn(message);
  }
}

function createRedisClient(
  options: GithubOAuthStateRedisClientOptions,
  onError: (message: string) => void,
): RedisClientType {
  const client = createClient({
    socket: {
      host: options.host,
      port: options.port,
      connectTimeout: options.connectTimeoutMs,
      reconnectStrategy: false,
    },
    database: options.db,
    disableOfflineQueue: true,
  });
  client.on('error', (error: unknown) => {
    onError(`Redis GitHub OAuth state connection error (${errorName(error)})`);
  });
  return client;
}

async function runWithTimeout<T>(
  operation: Promise<T>,
  ms: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new GithubOAuthStateTimeoutError()),
          ms,
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function errorName(error: unknown): string {
  return error instanceof Error && error.name ? error.name : 'UnknownError';
}
