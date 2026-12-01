import { Logger } from '@nestjs/common';
import type { Database } from '../database/database.js';
import type { MailService } from '../mail/mail.service.js';
import { hashCode } from './verification-code.js';
import { VerificationCodeService } from './verification-code.service.js';

// The database is mocked: what its WHERE clauses let through (60 s cooldown,
// 3 attempts, expiry) is checked against real Postgres in
// test/email-verification.e2e-spec.ts. Here — what the service does with the
// rows it gets back.
describe('VerificationCodeService', () => {
  const user = { id: 'user-1', email: 'ann@example.test' };
  const mail = { send: vi.fn() };
  // The last call of each query chain resolves to what the test puts here.
  let returned: unknown[];
  // What the UPDATE of `users` inside the transaction returns: no row when
  // the password hash no longer matches.
  let verifiedUsers: unknown[];
  // What `send`'s SELECT … FOR SHARE finds: no row when the email is
  // verified already.
  let unverifiedUsers: unknown[];
  const insert = () => ({
    values: () => ({
      onConflictDoUpdate: () => ({ returning: async () => returned }),
    }),
  });
  const tx = {
    select: () => ({
      from: () => ({ where: () => ({ for: async () => unverifiedUsers }) }),
    }),
    insert: vi.fn(insert),
    update: vi.fn(() => ({
      set: () => ({ where: () => ({ returning: async () => verifiedUsers }) }),
    })),
    delete: vi.fn(() => ({ where: vi.fn() })),
  };
  const db = {
    update: () => ({
      set: () => ({ where: () => ({ returning: async () => returned }) }),
    }),
    transaction: vi.fn(async <T>(run: (t: typeof tx) => Promise<T>) => run(tx)),
  };
  let service: VerificationCodeService;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    verifiedUsers = [{ id: user.id }];
    unverifiedUsers = [{ id: user.id }];
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    service = new VerificationCodeService(
      db as unknown as Database,
      mail as unknown as MailService,
    );
  });

  describe('send', () => {
    it('emails a six-digit code when the database issued one', async () => {
      returned = [{ userId: user.id }];

      await service.send(user);

      expect(mail.send).toHaveBeenCalledOnce();
      const email = mail.send.mock.calls[0][0];
      expect(email.to).toBe(user.email);
      expect(email.text).toMatch(/\d{6}/);
    });

    it('sends nothing during the cooldown', async () => {
      returned = [];

      await service.send(user);

      expect(mail.send).not.toHaveBeenCalled();
    });

    it('issues and sends nothing once the email is verified', async () => {
      unverifiedUsers = [];
      returned = [{ userId: user.id }];

      await service.send(user);

      expect(tx.insert).not.toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('does not throw when the email fails, and logs no code or address', async () => {
      returned = [{ userId: user.id }];
      // Like nodemailer's refused recipient: the server's answer, with the
      // address, is in the message.
      mail.send.mockRejectedValue(
        Object.assign(
          new Error(`Recipient command failed: 550 <${user.email}> rejected`),
          { code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' },
        ),
      );

      await expect(service.send(user)).resolves.toBeUndefined();

      const code = /\d{6}/.exec(mail.send.mock.calls[0][0].text)?.[0];
      const logged = JSON.stringify(logError.mock.calls);
      expect(logged).toContain(user.id);
      expect(logged).toContain('EENVELOPE');
      expect(logged).not.toContain(user.email);
      expect(code && logged.includes(code)).toBe(false);
    });
  });

  describe('verify', () => {
    const codeHash = hashCode('123456');

    it('marks the email verified and deletes the code on the right code', async () => {
      returned = [{ codeHash, attempts: 1 }];

      await expect(service.verify(user.id, '123456', 'pw-hash')).resolves.toBe(
        'verified',
      );
      expect(db.transaction).toHaveBeenCalledOnce();
      expect(tx.update).toHaveBeenCalledOnce();
      expect(tx.delete).toHaveBeenCalledOnce();
    });

    it('keeps the code when the password changed meanwhile', async () => {
      returned = [{ codeHash, attempts: 1 }];
      verifiedUsers = [];

      await expect(service.verify(user.id, '123456', 'pw-hash')).resolves.toBe(
        'password_changed',
      );
      expect(tx.delete).not.toHaveBeenCalled();
    });

    it('changes nothing on a wrong code', async () => {
      returned = [{ codeHash, attempts: 1 }];

      await expect(service.verify(user.id, '000000', 'pw-hash')).resolves.toBe(
        'invalid_code',
      );
      expect(db.transaction).not.toHaveBeenCalled();
    });

    it('answers code_expired when no live code was found', async () => {
      returned = [];

      await expect(service.verify(user.id, '123456', 'pw-hash')).resolves.toBe(
        'code_expired',
      );
      expect(db.transaction).not.toHaveBeenCalled();
    });
  });
});
