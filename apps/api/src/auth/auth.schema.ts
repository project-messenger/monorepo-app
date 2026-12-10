import { z } from 'zod';
import { userTextSchema } from '../common/user-text.schema.js';

// One rule for register, login and the stored value (PR 2: the unique index is
// on the normalized email): trim → Unicode NFC → lower case, the same rule
// @nestjs/authentication uses. ` Foo@Bar.com ` and `foo@bar.com` are one
// account. The overwrites run in order before `.check(z.email())`; `z.email()`
// as the base type would check the format first and reject the spaces. The
// check keeps `format: email` in OpenAPI (a `.pipe()` would drop it).
// https://zod.dev/packages/core?id=checks
const email = z
  .string()
  .trim()
  .normalize('NFC')
  .toLowerCase()
  .check(z.email())
  .max(254);

export const UserSchema = z
  .object({
    id: z.uuid(),
    email: z.email(),
    name: z.string(),
  })
  .meta({ id: 'User' });
export type User = z.infer<typeof UserSchema>;

// PasswordHasher (@nestjs/authentication) hashes the NFKC form of the password
// and throws a RangeError past 4096 UTF-8 bytes. NFKC can make a string much
// longer (U+FDFA becomes 18 characters), so 128 characters can still be over the
// limit, and without this check registration would answer 500.
const MAX_PASSWORD_BYTES = 4096;
const fitsPasswordHasher = (password: string) =>
  Buffer.byteLength(password.normalize('NFKC'), 'utf8') <= MAX_PASSWORD_BYTES;

export const RegisterRequestSchema = z
  .object({
    name: userTextSchema({ min: 2, max: 100 }),
    email,
    // Upper bound: hashing a huge string is slow, so a long password is a cheap DoS.
    password: z.string().min(8).max(128).refine(fitsPasswordHasher, {
      message: 'Password is too long after Unicode normalization',
    }),
  })
  .meta({ id: 'RegisterRequest' });
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z
  .object({
    email,
    // No min length here: the length rule is for new passwords only, and a
    // "too short" error would tell an attacker something about the account.
    password: z.string().min(1).max(128),
  })
  .meta({ id: 'LoginRequest' });
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

// ADR-0017: registration answers the same whether the email was free or not,
// so the body only repeats the address the code went to.
export const RegisterResponseSchema = z
  .object({ email: z.email() })
  .meta({ id: 'RegisterResponse' });
export type RegisterResponse = z.infer<typeof RegisterResponseSchema>;

// The code is entered with the password (ADR-0017): a code alone would let
// whoever re-registered the address last confirm it with their password.
export const VerifyEmailRequestSchema = z
  .object({
    email,
    password: LoginRequestSchema.shape.password,
    // Six digits as a string: "004217" must keep its zeros. Trimmed, because
    // a code pasted from an email often brings a space along.
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'The code is six digits'),
  })
  .meta({ id: 'VerifyEmailRequest' });
export type VerifyEmailRequest = z.infer<typeof VerifyEmailRequestSchema>;

export const ResendVerificationCodeRequestSchema = z
  .object({ email })
  .meta({ id: 'ResendVerificationCodeRequest' });
export type ResendVerificationCodeRequest = z.infer<
  typeof ResendVerificationCodeRequestSchema
>;

// KAN-89. It always answers 204, so the format check is its only error.
export const ForgotPasswordRequestSchema = z
  .object({ email })
  .meta({ id: 'ForgotPasswordRequest' });
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequestSchema>;

export const ResetPasswordRequestSchema = z
  .object({
    // The `token` query parameter of the link, passed on as it is. No format
    // check here: a mangled token gets the same `invalid_reset_token` as an
    // expired one, which is what the page should show.
    token: z.string().min(1).max(256),
    // The same rules as a new password at sign-up.
    password: RegisterRequestSchema.shape.password,
  })
  .meta({ id: 'ResetPasswordRequest' });
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequestSchema>;
