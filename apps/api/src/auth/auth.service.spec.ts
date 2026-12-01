import {
  BadRequestException,
  ForbiddenException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher, SignInService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { MailService } from '../mail/mail.service.js';
import { UsersService } from '../users/users.service.js';
import { AuthService } from './auth.service.js';
import { VerificationCodeService } from './verification-code.service.js';

// The database, the session, the codes and the mail are mocked: real users,
// cookies and emails are checked in test/*.e2e-spec.ts. The hasher is real but
// cheap (logN 10 instead of 17), as the package suggests for tests.
describe('AuthService', () => {
  const user = { id: 'user-1', email: 'ann@example.com', name: 'Ann' };
  const passwords = new PasswordHasher({ logN: 10 });
  const users = {
    registerUnverified: vi.fn(),
    findCredentialsByEmail: vi.fn(),
  };
  const signInService = { signIn: vi.fn(), signOut: vi.fn() };
  const codes = { send: vi.fn(), verify: vi.fn() };
  const mail = { send: vi.fn() };
  let auth: AuthService;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.resetAllMocks();
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: users },
        { provide: PasswordHasher, useValue: passwords },
        { provide: SignInService, useValue: signInService },
        { provide: VerificationCodeService, useValue: codes },
        { provide: MailService, useValue: mail },
      ],
    }).compile();
    auth = moduleRef.get(AuthService);
  });

  // What a call threw, to compare whole error bodies.
  async function errorOf(promise: Promise<unknown>) {
    const error: unknown = await promise.then(
      () => undefined,
      (err: unknown) => err,
    );
    expect(signInService.signIn).not.toHaveBeenCalled();
    return error;
  }

  describe('register', () => {
    const body = { name: 'Ann', email: user.email, password: 'secret-123' };

    it('stores a hash of the password, never the password', async () => {
      users.registerUnverified.mockResolvedValue(user);

      await auth.register(body);

      const { passwordHash } = users.registerUnverified.mock.calls[0][0];
      expect(passwordHash).not.toContain(body.password);
      expect(await passwords.verify(body.password, passwordHash)).toBe(true);
    });

    it('sends a code to an unverified account and does not sign in', async () => {
      users.registerUnverified.mockResolvedValue(user);

      await expect(auth.register(body)).resolves.toEqual({
        email: user.email,
      });
      expect(codes.send).toHaveBeenCalledWith(user);
      expect(mail.send).not.toHaveBeenCalled();
      expect(signInService.signIn).not.toHaveBeenCalled();
    });

    it('answers the same for a verified email and tells its owner', async () => {
      users.registerUnverified.mockResolvedValue(undefined);

      await expect(auth.register(body)).resolves.toEqual({
        email: user.email,
      });
      expect(codes.send).not.toHaveBeenCalled();
      expect(mail.send).toHaveBeenCalledWith(
        expect.objectContaining({ to: user.email }),
      );
      expect(signInService.signIn).not.toHaveBeenCalled();
    });

    it('answers the same when the account-exists email fails', async () => {
      users.registerUnverified.mockResolvedValue(undefined);
      // nodemailer puts the server's answer, address included, in `message`.
      mail.send.mockRejectedValue(
        new Error(`Recipient command failed: 550 <${user.email}> rejected`),
      );

      await expect(auth.register(body)).resolves.toEqual({
        email: user.email,
      });
      const logged = JSON.stringify(logError.mock.calls);
      expect(logged).toContain('account-exists');
      expect(logged).not.toContain(user.email);
    });
  });

  describe('with a stored password', () => {
    const password = 'secret-123';
    let passwordHash: string;

    beforeAll(async () => {
      passwordHash = await passwords.hash(password);
    });

    function stored(emailVerified: boolean) {
      users.findCredentialsByEmail.mockResolvedValue({
        user,
        passwordHash,
        emailVerified,
      });
    }

    describe('login', () => {
      it('signs a verified user in and returns them', async () => {
        stored(true);

        await expect(auth.login({ email: user.email, password })).resolves.toBe(
          user,
        );
        expect(signInService.signIn).toHaveBeenCalledWith(user.id, {
          method: 'password',
        });
      });

      it('answers 403 email_not_verified and sends a code', async () => {
        stored(false);

        const error = await errorOf(
          auth.login({ email: user.email, password }),
        );

        expect(error).toBeInstanceOf(ForbiddenException);
        expect((error as ForbiddenException).getResponse()).toMatchObject({
          errorCode: 'email_not_verified',
        });
        expect(codes.send).toHaveBeenCalledWith(user);
      });

      it('answers one 401 for a wrong password and an unknown email', async () => {
        stored(false);
        const wrongPassword = await errorOf(
          auth.login({ email: user.email, password: 'wrong-password' }),
        );

        users.findCredentialsByEmail.mockResolvedValue(undefined);
        const unknownEmail = await errorOf(
          auth.login({ email: 'nobody@example.com', password }),
        );

        expect(wrongPassword).toBeInstanceOf(UnauthorizedException);
        expect(
          (wrongPassword as UnauthorizedException).getResponse(),
        ).toMatchObject({ statusCode: 401, errorCode: 'invalid_credentials' });
        expect((unknownEmail as UnauthorizedException).getResponse()).toEqual(
          (wrongPassword as UnauthorizedException).getResponse(),
        );
        // A wrong password must not reveal that the account is unverified.
        expect(codes.send).not.toHaveBeenCalled();
      });

      it('checks a dummy hash for an unknown email, so timing matches', async () => {
        users.findCredentialsByEmail.mockResolvedValue(undefined);
        const verify = vi.spyOn(passwords, 'verify');

        await errorOf(auth.login({ email: 'nobody@example.com', password }));

        expect(verify).toHaveBeenCalledWith(password, undefined);
        verify.mockRestore();
      });

      it('answers the same 401 for an account without a password', async () => {
        users.findCredentialsByEmail.mockResolvedValue({
          user,
          passwordHash: null,
          emailVerified: true,
        });

        const error = await errorOf(
          auth.login({ email: user.email, password }),
        );
        expect((error as UnauthorizedException).getResponse()).toMatchObject({
          errorCode: 'invalid_credentials',
        });
      });
    });

    describe('verifyEmail', () => {
      const body = () => ({ email: user.email, password, code: '123456' });

      it('signs in when the code is right', async () => {
        stored(false);
        codes.verify.mockResolvedValue('verified');

        await expect(auth.verifyEmail(body())).resolves.toBe(user);
        expect(codes.verify).toHaveBeenCalledWith(
          user.id,
          '123456',
          passwordHash,
        );
        expect(signInService.signIn).toHaveBeenCalledWith(user.id, {
          method: 'password',
        });
      });

      it.each(['invalid_code', 'code_expired'] as const)(
        'answers 400 %s',
        async (result) => {
          stored(false);
          codes.verify.mockResolvedValue(result);

          const error = await errorOf(auth.verifyEmail(body()));

          expect(error).toBeInstanceOf(BadRequestException);
          expect((error as BadRequestException).getResponse()).toMatchObject({
            errorCode: result,
          });
        },
      );

      it('answers 401 when a registration replaced the password meanwhile', async () => {
        stored(false);
        codes.verify.mockResolvedValue('password_changed');

        const error = await errorOf(auth.verifyEmail(body()));

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect((error as UnauthorizedException).getResponse()).toMatchObject({
          errorCode: 'invalid_credentials',
        });
      });

      it('spends no attempt on a wrong password', async () => {
        stored(false);

        const error = await errorOf(
          auth.verifyEmail({ ...body(), password: 'wrong-password' }),
        );

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect(codes.verify).not.toHaveBeenCalled();
      });

      it('just signs in when the email is verified already', async () => {
        stored(true);

        await expect(auth.verifyEmail(body())).resolves.toBe(user);
        expect(codes.verify).not.toHaveBeenCalled();
        expect(signInService.signIn).toHaveBeenCalledOnce();
      });
    });
  });

  describe('resendCode', () => {
    it('sends a code to an unverified account', async () => {
      users.findCredentialsByEmail.mockResolvedValue({
        user,
        passwordHash: 'hash',
        emailVerified: false,
      });

      await auth.resendCode({ email: user.email });

      expect(codes.send).toHaveBeenCalledWith(user);
    });

    it('does nothing for a verified or unknown email', async () => {
      users.findCredentialsByEmail.mockResolvedValue({
        user,
        passwordHash: 'hash',
        emailVerified: true,
      });
      await auth.resendCode({ email: user.email });

      users.findCredentialsByEmail.mockResolvedValue(undefined);
      await auth.resendCode({ email: 'nobody@example.com' });

      expect(codes.send).not.toHaveBeenCalled();
    });
  });

  it('logout ends the session', async () => {
    signInService.signOut.mockResolvedValue(false);

    await expect(auth.logout()).resolves.toBeUndefined();
    expect(signInService.signOut).toHaveBeenCalledOnce();
  });
});
