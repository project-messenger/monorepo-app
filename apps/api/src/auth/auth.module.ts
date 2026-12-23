import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import type { Env } from '../config/env.schema.js';
import { MailModule } from '../mail/mail.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { DrizzleEmailTokenStore } from './email-token.store.js';
import { GithubAccountsService } from './github-accounts.service.js';
import { GithubAuthController } from './github-auth.controller.js';
import { GithubAuthService } from './github-auth.service.js';
import { GithubOAuthStateStore } from './github-oauth-state.store.js';
import { GithubOAuthClient } from './github.client.js';
import { GithubTokenCipher } from './github-token-cipher.js';
import { GithubUserTokensService } from './github-user-tokens.service.js';
import {
  PASSWORD_RESET_TTL_MINUTES,
  PasswordResetAccountHandler,
} from './password-reset.handler.js';
import { SessionAuth } from './session-auth.provider.js';
import { sessionCookieName } from './session-cookie.js';
import { SessionEndings } from './session-endings.js';
import {
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
} from './session-lifetime.js';
import { DrizzleSessionStore } from './session.store.js';
import { VerificationCodeService } from './verification-code.service.js';

@Module({
  imports: [
    // Global (`isGlobal` defaults to true) and registers AuthenticationGuard
    // as a global guard: every route needs a session unless it is `@Public()`.
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        session: {
          // ADR-0013 lifetimes, in session-lifetime.ts: the WebSocket gateway
          // needs them too.
          absoluteTtl: SESSION_ABSOLUTE_TTL_MS,
          idleTtl: SESSION_IDLE_TTL_MS,
          // `sid` in local development, `__Host-sid` on HTTPS (Safari).
          cookieName: sessionCookieName(
            config.get('CORS_ORIGIN', { infer: true }),
          ),
          // The same list as app.enableCsrfProtection() in src/app.setup.ts:
          // the frontend is on another origin than the API.
          trustedOrigins: [config.get('CORS_ORIGIN', { infer: true })],
        },
        // KAN-89. The link leads to the frontend page, which posts the token
        // with the new password to `POST /auth/reset-password`.
        passwordReset: {
          url: `${config.get('CORS_ORIGIN', { infer: true })}/reset-password`,
          ttl: `${PASSWORD_RESET_TTL_MINUTES}m`,
        },
      }),
    }),
    UsersModule,
    MailModule,
  ],
  controllers: [AuthController, GithubAuthController],
  // DrizzleSessionStore, DrizzleEmailTokenStore, SessionAuth and
  // PasswordResetAccountHandler register themselves with the package in their
  // constructors.
  providers: [
    AuthService,
    VerificationCodeService,
    DrizzleSessionStore,
    DrizzleEmailTokenStore,
    SessionAuth,
    PasswordResetAccountHandler,
    SessionEndings,
    GithubOAuthClient,
    GithubTokenCipher,
    GithubUserTokensService,
    GithubAccountsService,
    GithubAuthService,
    {
      provide: GithubOAuthStateStore,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new GithubOAuthStateStore({
          host: config.get('REDIS_HOST', { infer: true }),
          port: config.get('REDIS_PORT', { infer: true }),
          db: config.get('REDIS_DB', { infer: true }),
        }),
    },
  ],
  // For the WebSocket gateway (src/realtime/): it reads sessions and closes
  // sockets of ended ones. GitHub services are also used by GithubModule.
  exports: [
    DrizzleSessionStore,
    SessionEndings,
    GithubOAuthClient,
    GithubOAuthStateStore,
    GithubTokenCipher,
    GithubUserTokensService,
    GithubAccountsService,
  ],
})
export class AuthModule {}
