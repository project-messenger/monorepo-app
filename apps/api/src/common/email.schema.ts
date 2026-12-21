import { z } from 'zod';

// One email rule for registration, login, invitations and rate-limit trackers:
// trim → Unicode NFC → lower case, the same rule @nestjs/authentication uses.
// ` Foo@Bar.com ` and `foo@bar.com` are one account. The overwrites run in
// order before `.check(z.email())`; `z.email()` as the base type would check
// the format first and reject the spaces. The check keeps `format: email` in
// OpenAPI (a `.pipe()` would drop it).
// https://zod.dev/packages/core?id=checks
export const normalizedEmailSchema = z
  .string()
  .trim()
  .normalize('NFC')
  .toLowerCase()
  .check(z.email())
  .max(254);
