import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import type { Env } from '../config/env.schema.js';
import { MailModule } from '../mail/mail.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { SessionAuth } from './session-auth.provider.js';
import { sessionCookieName } from './session-cookie.js';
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
          // ADR-0013: one lifetime for everyone, no "remember me". The
          // package defaults are shorter ('7d' and '1d').
          absoluteTtl: '30d',
          idleTtl: '7d',
          // `sid` in local development, `__Host-sid` on HTTPS (Safari).
          cookieName: sessionCookieName(
            config.get('CORS_ORIGIN', { infer: true }),
          ),
          // The same list as app.enableCsrfProtection() in src/app.setup.ts:
          // the frontend is on another origin than the API.
          trustedOrigins: [config.get('CORS_ORIGIN', { infer: true })],
        },
      }),
    }),
    UsersModule,
    MailModule,
  ],
  controllers: [AuthController],
  // DrizzleSessionStore and SessionAuth register themselves with the package
  // in their constructors.
  providers: [
    AuthService,
    VerificationCodeService,
    DrizzleSessionStore,
    SessionAuth,
  ],
})
export class AuthModule {}
