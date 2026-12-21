import { SetMetadata } from '@nestjs/common';
import type { RateLimitPolicyName } from './rate-limit.policies.js';

export const RATE_LIMIT_POLICY = 'rate_limit:policy';

/** Marks a route handler with its fixed-window policy (src/rate-limit/). */
export const RateLimit = (policy: RateLimitPolicyName) =>
  SetMetadata(RATE_LIMIT_POLICY, policy);
