import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  SessionCookieProvider,
  type SessionRecord,
} from '@nestjs/authentication';
import { UsersService, type PublicUser } from '../users/users.service.js';

/**
 * Signs a request in by its session cookie (ADR-0013). SessionService has
 * already found a live session for the cookie; this class only loads its
 * user. The global AuthenticationGuard runs it on every route without
 * `@Public()`, and `@CurrentUser()` returns what `validate()` returned.
 */
@Injectable()
export class SessionAuth extends SessionCookieProvider<PublicUser> {
  constructor(
    private readonly users: UsersService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  // `null` ends the session (the user is gone). Sessions are deleted with
  // their user (ON DELETE CASCADE), so this only covers a request that read
  // the session just before the user was deleted.
  protected async validate(session: SessionRecord): Promise<PublicUser | null> {
    return (await this.users.findById(session.userId)) ?? null;
  }
}
