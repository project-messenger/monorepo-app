import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PasswordHasher, SignInService } from '@nestjs/authentication';
import { UsersService, type PublicUser } from '../users/users.service.js';
import type { LoginRequest, RegisterRequest } from './auth.schema.js';

/**
 * Registration and password sign-in (ADR-0013). The session itself (cookie,
 * token hash, previous session deleted, 403 for another origin) is
 * SignInService's job; this class decides who the user is.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly passwords: PasswordHasher,
    private readonly signInService: SignInService,
  ) {}

  /** Creates the account and signs it in. 409 `email_taken` for a taken email. */
  async register({
    name,
    email,
    password,
  }: RegisterRequest): Promise<PublicUser> {
    const passwordHash = await this.passwords.hash(password);
    const user = await this.users.create({ name, email, passwordHash });
    await this.signInService.signIn(user.id, { method: 'password' });
    return user;
  }

  /**
   * One 401 for an unknown email, a wrong password and an account without a
   * password (GitHub only, KAN-56), so the answer doesn't reveal which emails
   * are registered. `verify()` checks a dummy hash when there is no stored
   * one, so the response time doesn't reveal it either.
   */
  async login({ email, password }: LoginRequest): Promise<PublicUser> {
    const found = await this.users.findCredentialsByEmail(email);
    const valid = await this.passwords.verify(password, found?.passwordHash);
    if (!found || !valid) {
      throw new UnauthorizedException('Invalid email or password', {
        errorCode: 'invalid_credentials',
      });
    }
    await this.signInService.signIn(found.user.id, { method: 'password' });
    return found.user;
  }

  /** Ends this browser's session, if it has one; no session is not an error. */
  async logout(): Promise<void> {
    await this.signInService.signOut();
  }
}
