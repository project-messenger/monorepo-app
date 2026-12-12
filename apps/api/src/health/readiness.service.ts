import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { createClient } from 'redis';
import type { Env } from '../config/env.schema.js';

/** Dependency probes use short-lived connections, never the application's sessions. */
@Injectable()
export class ReadinessService {
  private pending?: Promise<boolean>;

  constructor(private readonly config: ConfigService<Env, true>) {}

  check(): Promise<boolean> {
    // Concurrent uptime requests share one probe instead of opening more connections.
    this.pending ??= this.probe().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async probe(): Promise<boolean> {
    const postgres = new Client({
      host: this.config.get('POSTGRES_HOST', { infer: true }),
      port: this.config.get('POSTGRES_PORT', { infer: true }),
      database: this.config.get('POSTGRES_DB', { infer: true }),
      user: this.config.get('POSTGRES_USER', { infer: true }),
      password: this.config.get('POSTGRES_PASSWORD', { infer: true }),
      connectionTimeoutMillis: 1000,
      query_timeout: 1000,
      statement_timeout: 1000,
    });
    const redis = createClient({
      socket: {
        host: this.config.get('REDIS_HOST', { infer: true }),
        port: this.config.get('REDIS_PORT', { infer: true }),
        connectTimeout: 1000,
        reconnectStrategy: false,
      },
      database: this.config.get('REDIS_DB', { infer: true }),
      disableOfflineQueue: true,
    });
    // Event listeners prevent unhandled errors; public probes expose no driver details.
    postgres.on('error', () => {});
    redis.on('error', () => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.all([
          postgres.connect().then(() => postgres.query('SELECT 1')),
          redis.connect().then(() => redis.ping()),
        ]).then(([, pong]) => pong === 'PONG'),
        new Promise<false>((resolve) => {
          // Also bounds Redis handshakes and a connected server that stops replying.
          timer = setTimeout(() => resolve(false), 2000);
        }),
      ]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      if (redis.isOpen) redis.destroy();
      // end() terminates a pending query too; cleanup cannot extend the HTTP deadline.
      void postgres.end().catch(() => {});
    }
  }
}
