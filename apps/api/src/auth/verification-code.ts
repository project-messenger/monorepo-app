import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

// Code rules from ADR-0017.
export const CODE_TTL_SECONDS = 15 * 60;
export const CODE_MAX_ATTEMPTS = 3;
export const CODE_RESEND_COOLDOWN_SECONDS = 60;

/**
 * Six random digits, leading zeros kept ("004217"). `randomInt` comes from
 * the OS's cryptographic generator, unlike `Math.random`, whose next values
 * can be predicted from earlier ones.
 */
export function generateCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** What the database stores instead of the code: SHA-256 as hex. */
export function hashCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

export type CodeCheck = 'verified' | 'invalid_code' | 'code_expired';

/**
 * Decides an attempt once the database has counted it. `row` is the code
 * after `attempts + 1`, or undefined when there was no live code to try (none,
 * expired, or out of attempts).
 *
 * A wrong last attempt answers `code_expired`, not `invalid_code`: the code is
 * burnt, and the client should offer a new one rather than another try.
 */
export function checkAttempt(
  code: string,
  row: { codeHash: string; attempts: number } | undefined,
): CodeCheck {
  if (!row) return 'code_expired';
  if (codeMatches(code, row.codeHash)) return 'verified';
  return row.attempts >= CODE_MAX_ATTEMPTS ? 'code_expired' : 'invalid_code';
}

// timingSafeEqual takes the same time wherever the first difference is, so
// response time says nothing about how close a guess was.
function codeMatches(code: string, storedHash: string): boolean {
  const given = Buffer.from(hashCode(code), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return given.length === stored.length && timingSafeEqual(given, stored);
}
