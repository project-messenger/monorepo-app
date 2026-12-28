import { type INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient, type RedisClientType } from 'redis';
import type { Server, ServerOptions } from 'socket.io';

/**
 * Options of every socket.io adapter of the app, with Redis or without.
 * `maxConcurrentMessages: 1`: Nest handles one socket's events of one kind
 * one at a time, in the order they came, so two `message:send` from one tab
 * get their numbers in the order they were sent (ADR-0019). Other sockets
 * are not held up.
 */
export const IO_ADAPTER_OPTIONS = { maxConcurrentMessages: 1 } as const;

export interface RedisConnection {
  host: string;
  port: number;
  db: number;
  /** Prefix of the Socket.IO pub/sub keys; instances of one app share it. */
  key: string;
}

/**
 * socket.io on top of Redis pub/sub, so a broadcast, `socketsLeave()` or
 * `disconnectSockets()` reaches sockets on every backend instance
 * (ADR-0011). The pattern from https://docs.nestjs.com/websockets/adapter,
 * with two additions: Redis errors are logged instead of ending the process
 * (connection errors and failed publishes), and the clients are closed when
 * the app shuts down.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly redisLogger = new Logger(RedisIoAdapter.name);
  private readonly clients: RedisClientType[] = [];
  private adapterConstructor?: ReturnType<typeof createAdapter>;

  constructor(
    app: INestApplicationContext,
    private readonly redis: RedisConnection,
  ) {
    super(app, IO_ADAPTER_OPTIONS);
  }

  /** Rejects when Redis is unreachable, so the server stops at startup. */
  async connectToRedis(): Promise<void> {
    const pubClient = this.createClient('pub');
    const subClient = this.createClient('sub');
    try {
      await Promise.all([pubClient.connect(), subClient.connect()]);
    } catch (err) {
      await this.closeClients();
      throw new Error(
        `Cannot connect to Redis at ${this.redis.host}:${this.redis.port}. ` +
          'Start it with `pnpm infra:up` and check REDIS_* in the root .env.',
        { cause: err },
      );
    }
    logFailedPublishes(pubClient, this.redisLogger);
    this.adapterConstructor = createAdapter(pubClient, subClient, {
      key: this.redis.key,
    });
  }

  override createIOServer(
    port: number | undefined,
    options?: ServerOptions,
  ): Server {
    if (!this.adapterConstructor) {
      throw new Error('Call connectToRedis() before the app starts');
    }
    const server = super.createIOServer(port, options);
    server.adapter(this.adapterConstructor);
    return server;
  }

  override async dispose(): Promise<void> {
    await super.dispose();
    await this.closeClients();
  }

  /**
   * The first connection fails at once (so startup does not hang when Redis
   * is down); after it, a lost connection is retried with a growing pause,
   * and the subscriber resubscribes by itself. node-redis ends the process
   * on an `error` event without a listener, so one is always attached.
   */
  private createClient(name: 'pub' | 'sub'): RedisClientType {
    let wasReady = false;
    const client: RedisClientType = createClient({
      socket: {
        host: this.redis.host,
        port: this.redis.port,
        reconnectStrategy: (retries, cause) =>
          wasReady ? Math.min(retries * 200, 5000) : cause,
      },
      database: this.redis.db,
    });
    client.on('ready', () => {
      wasReady = true;
    });
    client.on('error', (err: unknown) => {
      if (wasReady) {
        this.redisLogger.warn(
          `Redis ${name} connection: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });
    this.clients.push(client);
    return client;
  }

  private async closeClients(): Promise<void> {
    const open = this.clients.filter((client) => client.isOpen);
    this.clients.length = 0;
    await Promise.all(open.map((client) => client.close()));
  }
}

/**
 * The adapter calls `publish()` without waiting for it. When the connection
 * drops, node-redis rejects the commands that wait for a reply, and an
 * unhandled rejection ends Node. So a failed publish is logged instead: the
 * message is lost (a broadcast misses the other instances), as with any
 * Redis outage.
 */
export function logFailedPublishes(
  client: Pick<RedisClientType, 'publish'>,
  logger: Pick<Logger, 'warn'>,
): void {
  const publish = client.publish.bind(client);
  // `publish` is read-only in the types, a method of the prototype at run
  // time: an own property on the instance shadows it.
  Object.defineProperty(client, 'publish', {
    value: (channel: string, message: string) =>
      publish(channel, message).catch((err: unknown) => {
        logger.warn(
          `Redis publish failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return 0;
      }),
  });
}
