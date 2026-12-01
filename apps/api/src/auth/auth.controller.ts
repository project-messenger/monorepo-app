import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import {
  LoginRequestSchema,
  RegisterRequestSchema,
  RegisterResponseSchema,
  ResendVerificationCodeRequestSchema,
  UserSchema,
  VerifyEmailRequestSchema,
  type LoginRequest,
  type RegisterRequest,
  type RegisterResponse,
  type ResendVerificationCodeRequest,
  type User,
  type VerifyEmailRequest,
} from './auth.schema.js';
import { AuthService } from './auth.service.js';

// Every state-changing request (POST, PUT, PATCH, DELETE) from an origin other
// than CORS_ORIGIN gets 403 from `app.enableCsrfProtection()` (src/app.setup.ts)
// before it reaches a handler. Describe it on every such endpoint.
const CROSS_ORIGIN_REFUSED =
  'The request came from an untrusted origin (not CORS_ORIGIN). Not a user error: the frontend address is misconfigured, or it is a CSRF attempt.';

// A 400 has two shapes, see BadRequestResponseSchema.
const BAD_REQUEST =
  'Invalid fields: `ValidationErrorResponse` with `errorCode: validation_failed` and `errors`. A body that is not valid JSON: `ErrorResponse` without `errorCode`.';

// The session is an httpOnly cookie set by the server, see ADR-0013: the
// frontend sends requests with `credentials: 'include'` and never reads it.
// SignInService sets and clears the cookie on the response by itself, so the
// handlers only return the body.
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiAcceptedResponse({
    standardSchema: RegisterResponseSchema,
    description:
      'Check your email: a six-digit code went to `email`. No session yet: it comes from `POST /auth/verify-email`. The same answer when the email already has an account (its owner gets an email instead), so it does not reveal which emails are registered (ADR-0017).',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_REQUEST,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  register(
    @Body({ schema: RegisterRequestSchema }) body: RegisterRequest,
  ): Promise<RegisterResponse> {
    return this.auth.register(body);
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: UserSchema,
    description: 'Signed in: the session cookie is set.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_REQUEST,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'Wrong email or password: `errorCode: invalid_credentials`. One answer for both, so it does not reveal which emails are registered.',
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `The password is right, but the email is not verified: \`errorCode: email_not_verified\`, no session. A new code is sent unless one went out less than 60 s ago; show the code screen. Without \`errorCode\`: ${CROSS_ORIGIN_REFUSED}`,
  })
  login(
    @Body({ schema: LoginRequestSchema }) body: LoginRequest,
  ): Promise<User> {
    return this.auth.login(body);
  }

  @Post('verify-email')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    standardSchema: UserSchema,
    description:
      'The email is verified and the user is signed in: the session cookie is set. Also 200 when the email was verified already and the password is right.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `\`errorCode: invalid_code\`: wrong code, attempts remain. \`errorCode: code_expired\`: no live code (15 minutes passed or 3 wrong attempts); ask for a new one. ${BAD_REQUEST}`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'Wrong email or password: `errorCode: invalid_credentials`. Checked before the code, and spends no attempt.',
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  verifyEmail(
    @Body({ schema: VerifyEmailRequestSchema }) body: VerifyEmailRequest,
  ): Promise<User> {
    return this.auth.verifyEmail(body);
  }

  @Post('verify-email/resend')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'Always 204. A new code is sent only to an unverified account, and at most once in 60 s; the frontend runs the countdown itself.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_REQUEST,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  resendCode(
    @Body({ schema: ResendVerificationCodeRequestSchema })
    body: ResendVerificationCodeRequest,
  ): Promise<void> {
    return this.auth.resendCode(body);
  }

  // Public: without a session it still answers 204 (see the contract below),
  // not the guard's 401.
  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The session is ended and the cookie is cleared. Also 204 when there was no session.',
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: CROSS_ORIGIN_REFUSED,
  })
  logout(): Promise<void> {
    return this.auth.logout();
  }

  @Get('me')
  @ApiOkResponse({
    standardSchema: UserSchema,
    description: 'The signed-in user.',
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'No live session: `errorCode: missing_credentials`. The same answer when there is no cookie and when the cookie is unknown, expired or ended by sign-out.',
  })
  // Not public: the global AuthenticationGuard answers 401 before the handler
  // runs, so `user` is always set here.
  me(@CurrentUser() user: User): User {
    return user;
  }
}
