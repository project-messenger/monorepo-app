import { Logger } from '@nestjs/common';
import type { AuthenticationRegistry } from '@nestjs/authentication';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { MailService } from '../mail/mail.service.js';
import { PasswordResetAccountHandler } from './password-reset.handler.js';

// The database is fake (test/fake-database.ts): what the queries find and lock
// is checked against real PostgreSQL in test/password-reset.e2e-spec.ts. Here —
// what the handler does with the rows it gets, and what it writes.
describe('PasswordResetAccountHandler', () => {
  const mail = { send: vi.fn() };
  const registry = { registerHandler: vi.fn() };
  const token = 'a'.repeat(43);
  const link = {
    userId: 'user-1',
    email: 'ann@example.test',
    url: `http://localhost:3000/reset-password?token=${token}`,
    expiresAt: new Date('2026-12-02T11:00:00Z'),
  };
  const createdAt = new Date('2026-12-02T10:00:00Z');
  const secondsBefore = (seconds: number) =>
    new Date(createdAt.getTime() - seconds * 1000);

  let queries: FakeQuery[];
  let fakeDb: ReturnType<typeof fakeDatabase>['db'];
  let logError: ReturnType<typeof vi.spyOn>;
  function handler(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    fakeDb = fake.db;
    return new PasswordResetAccountHandler(
      fake.db,
      mail as unknown as MailService,
      registry as unknown as AuthenticationRegistry,
    );
  }
  const deletes = () => queries.filter((query) => query.kind === 'delete');
  // The answers of send()'s transaction: the locked user row, this link's
  // token, then the account's other reset tokens.
  const sendAnswers = (earlier: Date[]) => [
    [{ id: link.userId }],
    [{ createdAt }],
    earlier.map((at) => ({ createdAt: at })),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  it('registers itself as the package’s password reset handler', () => {
    const created = handler([]);

    expect(registry.registerHandler).toHaveBeenCalledWith(
      'passwordReset',
      created,
    );
  });

  describe('findUser', () => {
    it('gives the account with its stored email and password hash', async () => {
      const account = { id: 'user-1', email: link.email, passwordHash: 'h' };

      expect(await handler([[account]]).findUser(link.email)).toEqual(account);
    });

    it('gives null for an unknown email', async () => {
      expect(await handler([[]]).findUser(link.email)).toBeNull();
    });
  });

  describe('send', () => {
    it('emails the link, then deletes the older links', async () => {
      const reset = handler([...sendAnswers([secondsBefore(61)]), []]);
      mail.send.mockImplementationOnce(() => {
        // The older links are still there while the email goes out.
        expect(deletes()).toEqual([]);
        return Promise.resolve();
      });

      await reset.send(link);

      expect(queries[0].args).toHaveProperty('for', 'no key update');
      expect(deletes()).toHaveLength(1);
      expect(mail.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: link.email,
          text: expect.stringContaining(link.url),
        }),
      );
    });

    it('sends nothing and deletes this link within 60 s of another', async () => {
      const reset = handler([...sendAnswers([secondsBefore(59)]), []]);

      await reset.send(link);

      expect(deletes()).toHaveLength(1);
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('counts a link saved after this one too', async () => {
      const later = new Date(createdAt.getTime() + 10);
      const reset = handler([...sendAnswers([later]), []]);

      await reset.send(link);

      expect(mail.send).not.toHaveBeenCalled();
    });

    it('sends nothing when the link is gone already', async () => {
      const reset = handler([[{ id: link.userId }], []]);

      await reset.send(link);

      expect(deletes()).toEqual([]);
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('logs a failed email without the link or the address, keeps the older links and does not throw', async () => {
      mail.send.mockRejectedValueOnce(
        new Error(`550 no such user ${link.email}`),
      );
      const reset = handler(sendAnswers([secondsBefore(61)]));

      await expect(reset.send(link)).resolves.toBeUndefined();

      expect(deletes()).toEqual([]);
      expect(logError).toHaveBeenCalledOnce();
      const [message] = logError.mock.calls[0] as [string];
      expect(message).toContain(link.userId);
      expect(message).not.toContain(token);
      expect(message).not.toContain(link.email);
    });

    it('logs a database error without its text and does not throw', async () => {
      // As Drizzle fails: the query and its parameters in `message`, the
      // driver's error with PostgreSQL's code in `cause`.
      const failed = new Error(`Failed query: select … params: ${link.email}`, {
        cause: Object.assign(new Error('deadlock detected'), {
          code: '40P01',
        }),
      });
      const reset = handler([]);
      vi.spyOn(fakeDb, 'transaction').mockRejectedValueOnce(failed);

      await expect(reset.send(link)).resolves.toBeUndefined();

      expect(mail.send).not.toHaveBeenCalled();
      expect(logError).toHaveBeenCalledOnce();
      const [message] = logError.mock.calls[0] as [string];
      expect(message).toContain(link.userId);
      expect(message).toContain('code=40P01');
      expect(message).not.toContain(link.email);
      expect(message).not.toContain(token);
    });
  });

  describe('updatePassword', () => {
    it('stores the hash, verifies the email and drops the sign-up code', async () => {
      const reset = handler([[], []]);

      await reset.updatePassword('user-1', 'new-hash');

      expect(queries.map((query) => query.kind)).toEqual(['update', 'delete']);
      expect(queries[0].args.set).toMatchObject({ passwordHash: 'new-hash' });
      expect(queries[0].args.set).toHaveProperty('emailVerifiedAt');
    });
  });
});
