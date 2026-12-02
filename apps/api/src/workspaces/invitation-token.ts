import { createHash, randomBytes } from 'node:crypto';

/**
 * The secret of an invitation link: 32 random bytes (256 bits) as base64url,
 * 43 characters, which fits InvitationTokenSchema. `randomBytes` comes from
 * the OS's cryptographic generator, so a token can't be guessed or predicted
 * from another one.
 */
export function generateInvitationToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * What the database stores instead of the token: SHA-256 as hex. A fast hash
 * is enough here (unlike passwords): 256 random bits can't be brute-forced.
 */
export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * The page of the frontend that opens the invitation (`frontend` is
 * CORS_ORIGIN, an origin without a trailing slash). The token is base64url,
 * so it goes into the path without encoding.
 */
export function invitationLink(frontend: string, token: string): string {
  return `${frontend}/invite/${token}`;
}
