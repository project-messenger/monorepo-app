import { checkAttempt, generateCode, hashCode } from './verification-code.js';

describe('generateCode', () => {
  it('returns six digits', () => {
    for (let i = 0; i < 100; i++) {
      expect(generateCode()).toMatch(/^\d{6}$/);
    }
  });
});

describe('hashCode', () => {
  it('is SHA-256 as hex and does not contain the code', () => {
    const hash = hashCode('004217');

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('004217');
    expect(hashCode('004217')).toBe(hash);
    expect(hashCode('004218')).not.toBe(hash);
  });
});

describe('checkAttempt', () => {
  const codeHash = hashCode('123456');

  it('verifies the right code', () => {
    expect(checkAttempt('123456', { codeHash, attempts: 1 })).toBe('verified');
  });

  it('accepts the right code on the last attempt', () => {
    expect(checkAttempt('123456', { codeHash, attempts: 3 })).toBe('verified');
  });

  it('answers invalid_code while attempts remain', () => {
    expect(checkAttempt('000000', { codeHash, attempts: 1 })).toBe(
      'invalid_code',
    );
    expect(checkAttempt('000000', { codeHash, attempts: 2 })).toBe(
      'invalid_code',
    );
  });

  it('answers code_expired when the last attempt is wrong', () => {
    expect(checkAttempt('000000', { codeHash, attempts: 3 })).toBe(
      'code_expired',
    );
  });

  it('answers code_expired when there is no live code', () => {
    expect(checkAttempt('123456', undefined)).toBe('code_expired');
  });

  it('does not throw on a malformed stored hash', () => {
    expect(checkAttempt('123456', { codeHash: 'abc', attempts: 1 })).toBe(
      'invalid_code',
    );
  });
});
