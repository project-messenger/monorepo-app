import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time check of GitHub's `X-Hub-Signature-256` header: HMAC-SHA256
 * over the raw body bytes with the webhook secret (ADR-0027). Any missing,
 * malformed or mismatching value returns `false`.
 */
export function verifyGithubWebhookSignature(
  secret: string,
  payload: Buffer,
  signature: string | undefined,
): boolean {
  if (!signature || !/^sha256=[0-9a-fA-F]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(payload).digest();
  const provided = Buffer.from(signature.slice('sha256='.length), 'hex');
  return (
    expected.length === provided.length && timingSafeEqual(expected, provided)
  );
}
