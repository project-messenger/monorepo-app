import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import { envSchema } from '../config/env.schema.js';
import { ReadinessService } from './readiness.service.js';

const clients = vi.hoisted(() => ({
  postgres: {
    connect: vi.fn(),
    query: vi.fn(),
    end: vi.fn(),
    on: vi.fn(),
  },
  redis: {
    connect: vi.fn(),
    ping: vi.fn(),
    destroy: vi.fn(),
    on: vi.fn(),
    isOpen: true,
  },
}));
vi.mock('pg', () => ({
  Client: class {
    constructor() {
      return clients.postgres;
    }
  },
}));
vi.mock('redis', () => ({ createClient: () => clients.redis }));

describe('ReadinessService', () => {
  let service: ReadinessService;

  beforeEach(() => {
    vi.resetAllMocks();
    clients.postgres.connect.mockResolvedValue(undefined);
    clients.postgres.query.mockResolvedValue({ rows: [{ value: 1 }] });
    clients.postgres.end.mockResolvedValue(undefined);
    clients.redis.connect.mockResolvedValue(undefined);
    clients.redis.ping.mockResolvedValue('PONG');
    clients.redis.isOpen = true;
    service = new ReadinessService(new ConfigService(envSchema.parse({})));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('requires both a PostgreSQL query and Redis PING and closes connections', async () => {
    expect(await service.check()).toBe(true);
    expect(clients.postgres.query).toHaveBeenCalledWith('SELECT 1');
    expect(clients.redis.ping).toHaveBeenCalledOnce();
    expect(clients.postgres.end).toHaveBeenCalledOnce();
    expect(clients.redis.destroy).toHaveBeenCalledOnce();
  });

  it.each(['postgres', 'redis'] as const)(
    'reports failure of %s without propagating details',
    async (dependency) => {
      clients[dependency].connect.mockRejectedValue(
        new Error('private connection details'),
      );
      expect(await service.check()).toBe(false);
      expect(clients.postgres.end).toHaveBeenCalledOnce();
      expect(clients.redis.destroy).toHaveBeenCalledOnce();
      clients[dependency].connect.mockResolvedValue(undefined);
      expect(await service.check()).toBe(true);
    },
  );

  it('bounds a connected Redis that stops replying and releases the next probe', async () => {
    vi.useFakeTimers();
    clients.redis.ping.mockImplementationOnce(() => new Promise(() => {}));
    const result = service.check();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toBe(false);
    expect(clients.redis.destroy).toHaveBeenCalledOnce();
    expect(await service.check()).toBe(true);
  });

  it('bounds a silent PostgreSQL connection', async () => {
    vi.useFakeTimers();
    clients.postgres.connect.mockImplementationOnce(
      () => new Promise(() => {}),
    );
    const result = service.check();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toBe(false);
    expect(clients.postgres.end).toHaveBeenCalledOnce();
  });

  it('shares in-flight probes across concurrent requests', async () => {
    const first = service.check();
    const second = service.check();
    expect(first).toBe(second);
    expect(await first).toBe(true);
    expect(clients.postgres.connect).toHaveBeenCalledOnce();
  });
});
