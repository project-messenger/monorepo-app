import { createHmac } from 'node:crypto';
import { verifyGithubWebhookSignature } from './github-webhook-signature.js';

const SECRET = 'webhook-secret';
const PAYLOAD = Buffer.from('{"zen":"coded"}', 'utf8');
const SIGNATURE = `sha256=${createHmac('sha256', SECRET)
  .update(PAYLOAD)
  .digest('hex')}`;

describe('verifyGithubWebhookSignature', () => {
  it('accepts the HMAC-SHA256 of the raw body', () => {
    expect(verifyGithubWebhookSignature(SECRET, PAYLOAD, SIGNATURE)).toBe(true);
    expect(
      verifyGithubWebhookSignature(
        SECRET,
        PAYLOAD,
        `sha256=${createHmac('sha256', SECRET)
          .update(PAYLOAD)
          .digest('hex')
          .toUpperCase()}`,
      ),
    ).toBe(true);
  });

  it('rejects a missing, malformed, wrong-secret or tampered signature', () => {
    expect(verifyGithubWebhookSignature(SECRET, PAYLOAD, undefined)).toBe(
      false,
    );
    expect(verifyGithubWebhookSignature(SECRET, PAYLOAD, 'sha1=abc')).toBe(
      false,
    );
    expect(
      verifyGithubWebhookSignature(SECRET, PAYLOAD, 'sha256=' + '0'.repeat(64)),
    ).toBe(false);
    expect(verifyGithubWebhookSignature('other', PAYLOAD, SIGNATURE)).toBe(
      false,
    );
    expect(
      verifyGithubWebhookSignature(
        SECRET,
        Buffer.from(`${PAYLOAD.toString()} `, 'utf8'),
        SIGNATURE,
      ),
    ).toBe(false);
  });
});
