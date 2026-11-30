import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { PasswordHasher, SignInService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { UsersService } from '../users/users.service.js';
import { AuthService } from './auth.service.js';

// The database and the session are mocked: real users and cookies are checked
// in test/auth-flow.e2e-spec.ts. The hasher is real but cheap (logN 10 instead
// of 17), as the package suggests for tests.
describe('AuthService', () => {
  const user = { id: 'user-1', email: 'ann@example.com', name: 'Ann' };
  const passwords = new PasswordHasher({ logN: 10 });
  const users = {
    create: vi.fn(),
    findCredentialsByEmail: vi.fn(),
  };
  const signInService = { signIn: vi.fn(), signOut: vi.fn() };
  let auth: AuthService;

  beforeEach(async () => {
    vi.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: users },
        { provide: PasswordHasher, useValue: passwords },
        { provide: SignInService, useValue: signInService },
      ],
    }).compile();
    auth = moduleRef.get(AuthService);
  });

  describe('register', () => {
    const body = { name: 'Ann', email: user.email, password: 'secret-123' };

    it('stores a hash of the password, never the password', async () => {
      users.create.mockResolvedValue(user);

      await auth.register(body);

      const { passwordHash } = users.create.mock.calls[0][0];
      expect(passwordHash).not.toContain(body.password);
      expect(await passwords.verify(body.password, passwordHash)).toBe(true);
    });

    it('signs the new user in and returns them', async () => {
      users.create.mockResolvedValue(user);

      await expect(auth.register(body)).resolves.toEqual(user);
      expect(signInService.signIn).toHaveBeenCalledWith(user.id, {
        method: 'password',
      });
    });

    it('does not sign in when the email is taken', async () => {
      users.create.mockRejectedValue(new ConflictException());

      await expect(auth.register(body)).rejects.toThrow(ConflictException);
      expect(signInService.signIn).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    const password = 'secret-123';
    let passwordHash: string;

    beforeAll(async () => {
      passwordHash = await passwords.hash(password);
    });

    it('signs in with the right password and returns the user', async () => {
      users.findCredentialsByEmail.mockResolvedValue({ user, passwordHash });

      await expect(auth.login({ email: user.email, password })).resolves.toBe(
        user,
      );
      expect(signInService.signIn).toHaveBeenCalledWith(user.id, {
        method: 'password',
      });
    });

    // One error for every failure: the same class, message and code.
    async function loginError(email: string, pass: string) {
      const error: unknown = await auth.login({ email, password: pass }).then(
        () => undefined,
        (err: unknown) => err,
      );
      expect(error).toBeInstanceOf(UnauthorizedException);
      expect(signInService.signIn).not.toHaveBeenCalled();
      return (error as UnauthorizedException).getResponse();
    }

    it('answers one 401 for a wrong password and an unknown email', async () => {
      users.findCredentialsByEmail.mockResolvedValue({ user, passwordHash });
      const wrongPassword = await loginError(user.email, 'wrong-password');

      users.findCredentialsByEmail.mockResolvedValue(undefined);
      const unknownEmail = await loginError('nobody@example.com', password);

      expect(wrongPassword).toMatchObject({
        statusCode: 401,
        errorCode: 'invalid_credentials',
      });
      expect(unknownEmail).toEqual(wrongPassword);
    });

    it('checks a dummy hash for an unknown email, so timing matches', async () => {
      users.findCredentialsByEmail.mockResolvedValue(undefined);
      const verify = vi.spyOn(passwords, 'verify');

      await loginError('nobody@example.com', password);

      expect(verify).toHaveBeenCalledWith(password, undefined);
      verify.mockRestore();
    });

    it('answers the same 401 for an account without a password', async () => {
      users.findCredentialsByEmail.mockResolvedValue({
        user,
        passwordHash: null,
      });

      expect(await loginError(user.email, password)).toMatchObject({
        errorCode: 'invalid_credentials',
      });
    });
  });

  it('logout ends the session', async () => {
    signInService.signOut.mockResolvedValue(false);

    await expect(auth.logout()).resolves.toBeUndefined();
    expect(signInService.signOut).toHaveBeenCalledOnce();
  });
});
