import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher, SignInService } from '@nestjs/authentication';
import { accountExistsEmail } from '../mail/account-exists-email.js';
import { describeMailError } from '../mail/mail-error.js';
import { MailService } from '../mail/mail.service.js';
import { UsersService, type PublicUser } from '../users/users.service.js';
import type {
  LoginRequest,
  RegisterRequest,
  RegisterResponse,
  ResendVerificationCodeRequest,
  VerifyEmailRequest,
} from './auth.schema.js';
import { VerificationCodeService } from './verification-code.service.js';

/** One error for every "this email and password don't sign in" case. */
const invalidCredentials = () =>
  new UnauthorizedException('Invalid email or password', {
    errorCode: 'invalid_credentials',
  });

/**
 * Registration, email codes and password sign-in (ADR-0013, ADR-0017). The
 * session itself (cookie, token hash, previous session deleted, 403 for
 * another origin) is SignInService's job; this class decides who the user is
 * and whether they may have one: only with a verified email.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UsersService,
    private readonly passwords: PasswordHasher,
    private readonly signInService: SignInService,
    private readonly codes: VerificationCodeService,
    private readonly mail: MailService,
  ) {}

  /**
   * Always the same answer, so it doesn't reveal which emails are registered.
   * No session: it comes with the code (`verifyEmail`).
   */
  async register({
    name,
    email,
    password,
  }: RegisterRequest): Promise<RegisterResponse> {
    const passwordHash = await this.passwords.hash(password);
    const pending = await this.users.registerUnverified({
      name,
      email,
      passwordHash,
    });
    if (pending) {
      await this.codes.send(pending);
    } else {
      await this.notifyAccountExists(email);
    }
    return { email };
  }

  /** 403 `email_not_verified` (and a new code) until the email is verified. */
  async login({ email, password }: LoginRequest): Promise<PublicUser> {
    const found = await this.checkPassword(email, password);
    if (!found.emailVerified) {
      await this.codes.send(found.user);
      throw new ForbiddenException('Email is not verified', {
        errorCode: 'email_not_verified',
      });
    }
    await this.signInService.signIn(found.user.id, { method: 'password' });
    return found.user;
  }

  /**
   * The password first: a wrong one answers 401 and spends no attempt, so
   * someone without it can't burn the owner's code. An already verified
   * account just signs in: pressing the button twice is not an error.
   */
  async verifyEmail({
    email,
    password,
    code,
  }: VerifyEmailRequest): Promise<PublicUser> {
    const found = await this.checkPassword(email, password);
    if (!found.emailVerified) {
      const result = await this.codes.verify(
        found.user.id,
        code,
        found.passwordHash,
      );
      if (result === 'password_changed') {
        // Someone registered this email again meanwhile: this password is no
        // longer the account's, so the same answer as for a wrong one.
        throw invalidCredentials();
      }
      if (result === 'invalid_code') {
        throw new BadRequestException('Invalid code', {
          errorCode: 'invalid_code',
        });
      }
      if (result === 'code_expired') {
        throw new BadRequestException(
          'The code has expired or ran out of attempts',
          { errorCode: 'code_expired' },
        );
      }
    }
    await this.signInService.signIn(found.user.id, { method: 'password' });
    return found.user;
  }

  /** Does nothing for an unknown or verified email: the answer is the same. */
  async resendCode({ email }: ResendVerificationCodeRequest): Promise<void> {
    const found = await this.users.findCredentialsByEmail(email);
    if (found && !found.emailVerified) {
      await this.codes.send(found.user);
    }
  }

  /** Ends this browser's session, if it has one; no session is not an error. */
  async logout(): Promise<void> {
    await this.signInService.signOut();
  }

  /**
   * One 401 for an unknown email, a wrong password and an account without a
   * password (GitHub only, KAN-56), so the answer doesn't reveal which emails
   * are registered. `verify()` checks a dummy hash when there is no stored
   * one, so the response time doesn't reveal it either.
   */
  private async checkPassword(email: string, password: string) {
    const found = await this.users.findCredentialsByEmail(email);
    const valid = await this.passwords.verify(password, found?.passwordHash);
    // `!found.passwordHash` never adds a case (`verify` is false without a
    // hash); it tells TypeScript the hash is a string from here on.
    if (!found?.passwordHash || !valid) throw invalidCredentials();
    return { ...found, passwordHash: found.passwordHash };
  }

  // Like a failed code email (ADR-0015): the request answers as usual.
  private async notifyAccountExists(email: string): Promise<void> {
    try {
      await this.mail.send(accountExistsEmail({ to: email }));
    } catch (error) {
      this.logger.error(
        `Could not send the account-exists email: ${describeMailError(error)}`,
      );
    }
  }
}
