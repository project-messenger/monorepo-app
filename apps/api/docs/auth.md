# Authentication (`src/auth/`, `src/users/`)

[← Backend rules](../AGENTS.md)

- **Every route needs a session by default**: `AuthenticationModule` registers a global guard (`src/auth/auth.module.ts`).
  Mark a route `@Public()` only when the contract says it works without one; the signed-in user is
  `@CurrentUser()` (type `PublicUser`, no password hash).
- Sessions: `DrizzleSessionStore`; sign-in and sign-out go through the package's `SignInService` (it sets the cookie,
  replaces the old session, refuses other origins) — don't set cookies or write `sessions` rows by hand.
- No session until the email is verified ([ADR-0017](../../../docs/adr/0017-email-verification-code.md)): `AuthService`
  signs in only a user whose `users.email_verified_at` is set. Codes go through `VerificationCodeService` (its limits
  are checked in SQL, with the database's `now()`); store only their hash and never log a code.
  `test/email-verification.e2e-spec.ts` reads codes from Mailpit (`test/mailpit.ts`).
- Password reset (KAN-89): the package's `PasswordResetService` runs it (`POST /auth/forgot-password`,
  `POST /auth/reset-password`); our side is `PasswordResetAccountHandler` (lookup, the email with its 60 s limit,
  the password update, which also verifies the email) and `DrizzleEmailTokenStore` (`email_tokens`, only the token's
  hash). The package registers both by their constructors, like the session store.
- Passwords: the package's `PasswordHasher` only. Never return the hash or put a password, code, token or cookie in a
  log; `test/auth-flow.e2e-spec.ts` checks the logs.
- The cookie name comes from `sessionCookieName()` (`src/auth/session-cookie.ts`); e2e tests run with the dev origin,
  so they expect `sid`.
- Tests that hash passwords override it with `new PasswordHasher({ logN: 10 })` (see `test/auth-flow.e2e-spec.ts`).
