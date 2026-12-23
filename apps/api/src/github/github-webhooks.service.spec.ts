import type { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { fakeDatabase } from '../../test/fake-database.js';
import type { Env } from '../config/env.schema.js';
import type { ProjectRoomsService } from '../realtime/project-rooms.js';
import {
  extractTaskNumbers,
  GithubWebhooksService,
} from './github-webhooks.service.js';

const SECRET = 'webhook-secret';

function setup(secret: string | null = SECRET) {
  const { db, queries } = fakeDatabase([]);
  const config = {
    get: (key: keyof Env) =>
      key === 'GITHUB_WEBHOOK_SECRET' ? (secret ?? undefined) : undefined,
  } as unknown as ConfigService<Env, true>;
  const rooms = {
    emitTaskUpdated: vi.fn(),
    emitGithubPullRequestsUpdated: vi.fn(),
  };
  const notifications = {
    notifyOpened: vi.fn(),
    notifyMerged: vi.fn(),
    notifyEvent: vi.fn(),
    notifyFinalChecksIfNeeded: vi.fn(),
  };
  const realtimeRooms = { emitNewMessage: vi.fn() };
  const githubApi = { fetchPullRequest: vi.fn() };
  const appClient = { createInstallationToken: vi.fn() };
  const service = new GithubWebhooksService(
    db,
    config,
    rooms as unknown as ProjectRoomsService,
    notifications as never,
    realtimeRooms as never,
    githubApi as never,
    appClient as never,
  );
  return { service, queries, rooms, realtimeRooms };
}

describe('extractTaskNumbers', () => {
  it('finds task keys case-insensitively with token boundaries', () => {
    expect(
      extractTaskNumbers(
        'GIT',
        'Fix GIT-12 and git-7; ignore XGIT-1, GIT-1a, GIT-01, GIT-1234567890, OTHER-3',
      ),
    ).toEqual([12, 7]);
    expect(extractTaskNumbers('A1', 'a1-2, A1-2 and a1x-2')).toEqual([2]);
    expect(extractTaskNumbers('GIT', 'nothing here')).toEqual([]);
  });
});

describe('GithubWebhooksService signature gate', () => {
  it('refuses a missing secret, missing raw body or wrong signature before touching the DB', async () => {
    const noSecret = setup(null);
    await expect(
      noSecret.service.handle({
        signature: 'sha256=' + '0'.repeat(64),
        deliveryId: 'd-1',
        event: 'ping',
        rawBody: Buffer.from('{}'),
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(noSecret.queries).toEqual([]);

    const { service, queries } = setup();
    await expect(
      service.handle({
        signature: 'sha256=' + '0'.repeat(64),
        deliveryId: 'd-1',
        event: 'ping',
        rawBody: Buffer.from('{}'),
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.handle({
        deliveryId: 'd-1',
        event: 'ping',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(queries).toEqual([]);
  });
});
