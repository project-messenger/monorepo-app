import { describe, expect, it } from 'vitest';
import {
  emailTrackerFromBody,
  ipEmailTracker,
  normalizeClientIp,
  rateLimitKey,
  sha256Hex,
} from './rate-limit.trackers.js';

describe('sha256Hex', () => {
  it('hashes with SHA-256 in hex', () => {
    // Known vector: SHA-256("abc").
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('ann@example.test')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('normalizeClientIp', () => {
  it('keeps IPv4 as is and trims the value', () => {
    expect(normalizeClientIp(' 203.0.113.7 ')).toBe('203.0.113.7');
  });

  it('unwraps an IPv4-mapped IPv6 address', () => {
    expect(normalizeClientIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('groups IPv6 by /64 so rotating addresses in one subnet share a count', () => {
    const first = normalizeClientIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    const second = normalizeClientIp('2001:db8:1:2:1111:2222:3333:4444');
    const other = normalizeClientIp('2001:db8:1:3::1');

    expect(first).toBe('2001:db8:1:2::/64');
    expect(second).toBe(first);
    expect(other).not.toBe(first);
    expect(normalizeClientIp('::1')).toBe('::1');
  });

  it('falls back to a placeholder when the address is missing', () => {
    expect(normalizeClientIp(undefined)).toBe('unknown');
    expect(normalizeClientIp('')).toBe('unknown');
    expect(normalizeClientIp('   ')).toBe('unknown');
  });
});

describe('emailTrackerFromBody', () => {
  it('uses the same normalization as register and login', () => {
    expect(emailTrackerFromBody({ email: '  Ann@Example.COM ' })).toBe(
      'ann@example.com',
    );
    expect(emailTrackerFromBody({ email: 'ANN@example.test\t' })).toBe(
      'ann@example.test',
    );
  });

  it('returns undefined for a missing, non-string or invalid email', () => {
    expect(emailTrackerFromBody({})).toBeUndefined();
    expect(emailTrackerFromBody({ email: 42 })).toBeUndefined();
    expect(emailTrackerFromBody({ email: 'not-an-email' })).toBeUndefined();
    expect(emailTrackerFromBody({ email: '  ' })).toBeUndefined();
    expect(emailTrackerFromBody(null)).toBeUndefined();
    expect(emailTrackerFromBody('ann@example.test')).toBeUndefined();
    expect(emailTrackerFromBody(undefined)).toBeUndefined();
  });
});

describe('ipEmailTracker', () => {
  it('joins the normalized IP and email with NUL', () => {
    expect(ipEmailTracker('203.0.113.7', 'ann@example.test')).toBe(
      '203.0.113.7\u0000ann@example.test',
    );
  });

  it('separates the same email for another IP and another email for the same IP', () => {
    const ip = '203.0.113.7';
    const email = 'ann@example.test';

    expect(ipEmailTracker(ip, email)).not.toBe(
      ipEmailTracker('198.51.100.20', email),
    );
    expect(ipEmailTracker(ip, email)).not.toBe(
      ipEmailTracker(ip, 'bob@example.test'),
    );
  });
});

describe('rateLimitKey', () => {
  it('names the namespace, policy and counter kind, and hashes the tracker', () => {
    const email = 'ann@example.test';
    const key = rateLimitKey('run-1', 'login', 'email', email);

    expect(key).toBe(`ratelimit:run-1:login:email:${sha256Hex(email)}`);
    expect(key).not.toContain(email);
    expect(key).toMatch(/^ratelimit:[^:]+:[^:]+:(ip|email):[0-9a-f]{64}$/);
  });

  it('separates IP and email counters, policies and namespaces', () => {
    const tracker = '203.0.113.7';
    const emailTracker = ipEmailTracker(tracker, 'ann@example.test');
    expect(
      new Set([
        rateLimitKey('run-1', 'login', 'ip', tracker),
        rateLimitKey('run-1', 'login', 'email', emailTracker),
        rateLimitKey('run-1', 'register', 'ip', tracker),
        rateLimitKey('run-2', 'login', 'ip', tracker),
      ]).size,
    ).toBe(4);
  });
});
