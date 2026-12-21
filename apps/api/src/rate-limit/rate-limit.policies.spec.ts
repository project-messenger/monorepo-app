import { RATE_LIMIT_POLICIES } from './rate-limit.policies.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('RATE_LIMIT_POLICIES', () => {
  it('covers the nine public auth routes with fixed windows', () => {
    expect(RATE_LIMIT_POLICIES).toEqual({
      login: {
        ip: { limit: 30, windowMs: 15 * MINUTE },
        email: { limit: 10, windowMs: 15 * MINUTE },
      },
      register: {
        ip: { limit: 20, windowMs: HOUR },
        email: { limit: 3, windowMs: HOUR },
      },
      'verify-email': {
        ip: { limit: 20, windowMs: 10 * MINUTE },
        email: { limit: 10, windowMs: 10 * MINUTE },
      },
      'verify-email-resend': {
        ip: { limit: 10, windowMs: HOUR },
        email: { limit: 3, windowMs: HOUR },
      },
      'forgot-password': {
        ip: { limit: 10, windowMs: HOUR },
        email: { limit: 3, windowMs: HOUR },
      },
      'reset-password': {
        ip: { limit: 10, windowMs: 15 * MINUTE },
      },
      'invitation-register': {
        ip: { limit: 10, windowMs: HOUR },
      },
      'github-start': {
        ip: { limit: 20, windowMs: 15 * MINUTE },
      },
      'github-callback': {
        ip: { limit: 30, windowMs: 15 * MINUTE },
      },
    });
  });
});
