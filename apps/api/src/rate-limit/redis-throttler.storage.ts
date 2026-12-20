import { Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { createClient, type RedisClientType } from 'redis';

/** Shape returned by `ThrottlerStorage.increment` (the package doesn't export its record type). */
export type RateLimitStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

/**
 * Fixed window in one atomic Redis script:
 *  - INCR the counter;
 *  - set the window only on the first hit (`count == 1`) or when a key lost
 *    its TTL (`pttl < 0`, e.g. written before a crash) — a later request never
 *    extends the window;
 *  - return `{ count, pttl }` in one round trip.
 */
export const INCREMENT_WINDOW_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local pttl = redis.call('PTTL', KEYS[1])
if count == 1 or pttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return { count, pttl }
`;

/** Node-redis calls that the storage needs; tests substitute a fake client. */
export interface RateLimitRedisClient {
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

export interface RateLimitRedisClientOptions {
  host: string;
  port: number;
  db: number;
  connectTimeoutMs: number;
}

export type RateLimitRedisClientFactory = (
  options: RateLimitRedisClientOptions,
) => RateLimitRedisClient;

export interface RedisRateLimitStorageConfig {
  host: string;
  port: number;
  db: number;
  /** Bound for opening the connection; a timeout fails open. */
  connectTimeoutMs?: number;
  /** Bound for one EVAL command; a timeout fails open. */
  commandTimeoutMs?: number;
  /** At most one warning about Redis per this interval (no log spam). */
  warningIntervalMs?: number;
  /** Unit tests only; production uses createClient() from `redis`. */
  createRedisClient?: RateLimitRedisClientFactory;
}

export type RateLimitWarningLogger = Pick<Logger, 'warn'>;

/** What the guard receives when Redis cannot answer: allow the request. */
export const FAIL_OPEN_RECORD: RateLimitStorageRecord = {
  totalHits: 0,
  timeToExpire: 0,
  isBlocked: false,
  timeToBlockExpire: 0,
};

const DEFAULT_CONNECT_TIMEOUT_MS = 1000;
const DEFAULT_COMMAND_TIMEOUT_MS = 1000;
const DEFAULT_WARNING_INTERVAL_MS = 60_000;

class RedisCommandTimeoutError extends Error {
  override readonly name = 'RedisCommandTimeoutError';
}

/**
 * Redis-backed fixed-window `ThrottlerStorage` (KAN-124). One instance is
 * shared by every route and every backend process, so the counters are
 * global: two API instances see the same counts.
 *
 * The Redis client is created only by the first `increment()` and connects
 * lazily, so building AppModule, `setupApp()` or the OpenAPI generator never
 * touches Redis. Any connection/command error or timeout fails open (a
 * warning is logged without keys, IPs or emails) instead of turning a public
 * route into a 500 or hanging it. Failed or timed-out clients are force-closed
 * with `destroy()` so a hung command cannot keep its socket open; shutdown
 * waits a bounded time for `close()` and destroys the client if it hangs.
 */
export class RedisThrottlerStorage
  implements ThrottlerStorage, OnApplicationShutdown
{
  private client?: RateLimitRedisClient;
  private connecting?: Promise<RateLimitRedisClient>;
  private lastWarningAt = Number.NEGATIVE_INFINITY;

  private readonly connectTimeoutMs: number;
  private readonly commandTimeoutMs: number;
  private readonly warningIntervalMs: number;
  private readonly clientFactory: RateLimitRedisClientFactory;

  constructor(
    private readonly config: RedisRateLimitStorageConfig,
    private readonly logger: RateLimitWarningLogger = new Logger(
      RedisThrottlerStorage.name,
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

  async increment(
    key: string,
    ttlMs: number,
    limit: number,
    _blockDuration: number,
    _throttlerName: string,
  ): Promise<RateLimitStorageRecord> {
    let client: RateLimitRedisClient | undefined;
    try {
      client = await this.getClient();
      const reply = await runWithTimeout(
        client.eval(INCREMENT_WINDOW_SCRIPT, {
          keys: [key],
          arguments: [String(ttlMs)],
        }),
        this.commandTimeoutMs,
      );
      const [rawCount, rawPttl] = Array.isArray(reply) ? reply : [];
      const count = Number(rawCount);
      const pttl = Number(rawPttl);
      if (!Number.isFinite(count) || !Number.isFinite(pttl)) {
        throw new Error('Unexpected Redis rate limit reply');
      }
      const retrySeconds = Math.max(1, Math.ceil(pttl / 1000));
      const isBlocked = count > limit;
      return {
        totalHits: count,
        timeToExpire: retrySeconds,
        isBlocked,
        timeToBlockExpire: isBlocked ? retrySeconds : 0,
      };
    } catch (error) {
      if (client) this.resetClient(client);
      this.warn(
        `Redis rate limit check failed (${errorName(error)}); allowing the request`,
      );
      return { ...FAIL_OPEN_RECORD };
    }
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
      // close() waits for pending commands, so a hung Redis must not block
      // shutdown forever: fall back to destroy() after the timeout.
      await runWithTimeout(client.close(), this.connectTimeoutMs);
    } catch {
      this.destroyQuietly(client);
    }
  }

  private getClient(): Promise<RateLimitRedisClient> {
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
    client: RateLimitRedisClient,
  ): Promise<RateLimitRedisClient> {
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

  private createClient(): RateLimitRedisClient {
    return this.clientFactory({
      host: this.config.host,
      port: this.config.port,
      db: this.config.db,
      connectTimeoutMs: this.connectTimeoutMs,
    });
  }

  private resetClient(client: RateLimitRedisClient): void {
    if (this.client === client) {
      this.client = undefined;
      this.connecting = undefined;
    }
    this.destroyQuietly(client);
  }

  /**
   * Force-closes a failed, timed-out or stale client. `close()` waits for
   * pending commands, so a hung EVAL would leave the old socket open after
   * resetClient(); `destroy()` rejects the command and frees the socket.
   */
  private destroyQuietly(client: RateLimitRedisClient): void {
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

/**
 * node-redis ends the process on an `error` event without a listener, so one
 * is always attached. `reconnectStrategy: false` keeps a down Redis from
 * retrying forever in the background; the next request tries a fresh
 * connection. `disableOfflineQueue` makes commands reject while disconnected
 * instead of piling up.
 */
export function createRedisClient(
  options: RateLimitRedisClientOptions,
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
    onError(`Redis rate limit connection error (${errorName(error)})`);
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
        timer = setTimeout(() => reject(new RedisCommandTimeoutError()), ms);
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
