import { SESSION_IDLE_TTL_MS, sessionDeadline } from './session-lifetime.js';

describe('sessionDeadline', () => {
  const now = new Date('2026-12-01T12:00:00Z').getTime();

  it('is the end of the idle timeout when it comes first', () => {
    const deadline = sessionDeadline({
      expiresAt: new Date(now + 20 * 24 * 60 * 60 * 1000),
      lastActiveAt: new Date(now),
    });

    expect(deadline.getTime()).toBe(now + SESSION_IDLE_TTL_MS);
  });

  it('is the absolute expiry when it comes first', () => {
    const expiresAt = new Date(now + 60 * 60 * 1000);

    const deadline = sessionDeadline({
      expiresAt,
      lastActiveAt: new Date(now),
    });

    expect(deadline).toStrictEqual(expiresAt);
  });
});
