import { DrizzleQueryError } from 'drizzle-orm';
import { ApplicationLogger } from './application-logger.js';
import { operations } from './request-context.js';

describe('ApplicationLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps SQLSTATE and invalid config keys without driver or config values', () => {
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const logger = new ApplicationLogger();
    const cause = Object.assign(new Error('private data'), { code: '23505' });
    logger.error(new DrizzleQueryError('SELECT $1', ['private'], cause));
    logger.error(new Error('Config validation error: METRICS_PORT: private'));
    const lines = output.mock.calls.map(([line]) => String(line)).join('');
    expect(lines).toContain('SQLSTATE 23505');
    expect(JSON.parse(String(output.mock.calls[1]?.[0])).message).toBe(
      'Config validation error: METRICS_PORT',
    );
    expect(lines).not.toMatch(/SELECT|private/);
  });

  it('matches only declared keys at the start of each configuration issue', () => {
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    new ApplicationLogger().error(
      new Error(
        'Config validation error: POSTGRES_PORT: private\nSMTP_PORT: private PORT: value\nUNKNOWN: private',
      ),
    );
    expect(JSON.parse(String(output.mock.calls[0]?.[0])).message).toBe(
      'Config validation error: POSTGRES_PORT, SMTP_PORT',
    );
  });

  it.each([
    [
      'Deferring channel backfill of 4 workspace(s): the 5 s startup budget is exhausted',
      'Deferring channel backfill',
    ],
    [
      'Deferring task discussion backfill of 2 workspace(s): the 5 s startup budget is exhausted',
      'Deferring task discussion backfill',
    ],
    [
      'Project private-id has no open default channel: the name is taken by a closed channel',
      'Project has no open default channel: the name is taken by a closed channel',
    ],
    [
      'Could not put the sockets of a returning member into the conversation rooms: private',
      'Could not put the sockets of a returning member into the conversation rooms',
    ],
    [
      'Could not take the sockets of a removed member out of the conversation rooms: private',
      'Could not take the sockets of a removed member out of the conversation rooms',
    ],
  ])('keeps the static conversation diagnostic: %s', (message, expected) => {
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    new ApplicationLogger().warn(message);
    const line = String(output.mock.calls[0]?.[0]);
    expect(JSON.parse(line).message).toBe(expected);
    expect(line).not.toContain('private');
  });

  it.each([
    'message:new local delivery failed',
    'message:new remote delivery failed',
    'message:updated local delivery failed',
    'message:updated remote delivery failed',
  ])('keeps only the delivery diagnostic: %s', (diagnostic) => {
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    new ApplicationLogger().warn(`${diagnostic}: private`, 'RealtimeRooms');
    const line = String(output.mock.calls[0]?.[0]);
    expect(JSON.parse(line).message).toBe(diagnostic);
    expect(line).not.toContain('private');
  });

  it('keeps concurrent operations apart and never prints untrusted error details', async () => {
    const logger = new ApplicationLogger();
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await Promise.all(
      ['one', 'two'].map((requestId) =>
        operations.run(
          { requestId, module: 'Controller', operation: 'send' + requestId },
          async () => {
            await Promise.resolve();
            logger.warn(
              'message:send failed: private message, token, SQL params',
              'RealtimeGateway',
            );
            logger.error(
              new Error('user@example.test'),
              'stack with password',
              'ExceptionsHandler',
            );
          },
        ),
      ),
    );
    const lines = output.mock.calls.map(([line]) => String(line));
    expect(lines).toHaveLength(4);
    for (const id of ['one', 'two']) {
      const related = lines.filter((line) =>
        line.includes('"requestId":"' + id + '"'),
      );
      expect(related).toHaveLength(2);
      expect(
        related.every((line) => line.includes('"operation":"send' + id + '"')),
      ).toBe(true);
    }
    expect(lines.join('')).toContain('message:send failed');
    expect(lines.join('')).not.toMatch(
      /private|token|params|password|user@example/,
    );
    expect(operations.getStore()).toBeUndefined();
  });
});
