import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerStorage,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { RATE_LIMIT_POLICY } from './rate-limit.decorator.js';
import { RATE_LIMIT_HEADERS } from './rate-limit.headers.js';
import type { RateLimitStorageRecord } from './redis-throttler.storage.js';
import {
  RATE_LIMIT_POLICIES,
  type RateLimitCounterPolicy,
  type RateLimitPolicyName,
} from './rate-limit.policies.js';
import {
  RATE_LIMIT_SETTINGS,
  type RateLimitSettings,
} from './rate-limit.settings.js';
import {
  emailTrackerFromBody,
  ipEmailTracker,
  normalizeClientIp,
  rateLimitKey,
} from './rate-limit.trackers.js';

interface HeaderResponse {
  setHeader(name: string, value: string): unknown;
}

interface RateLimitedRequest {
  ip?: string;
  body?: unknown;
}

interface CounterResult {
  limit: number;
  record: RateLimitStorageRecord;
}

const UNAVAILABLE: RateLimitStorageRecord = {
  totalHits: 0,
  timeToExpire: 0,
  isBlocked: false,
  timeToBlockExpire: 0,
};

/**
 * Global guard for the public auth routes marked with `@RateLimit(policy)`.
 * Every protected request increments the per-IP counter and, if the body has
 * a valid email, the per-IP-and-email counter too — blocked or successful.
 * When either counter is over its limit, the guard answers 429 before the
 * handler, pipes and mail run. If either counter fails open (Redis error,
 * totalHits 0), the whole request passes without rate-limit headers. Other
 * routes pass untouched.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(RATE_LIMIT_SETTINGS)
    private readonly settings: RateLimitSettings,
    @InjectThrottlerStorage()
    private readonly storage: ThrottlerStorage,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policyName = this.reflector.getAllAndOverride<
      RateLimitPolicyName | undefined
    >(RATE_LIMIT_POLICY, [context.getHandler(), context.getClass()]);
    if (!policyName || !this.settings.enabled) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<RateLimitedRequest>();
    const response = http.getResponse<HeaderResponse>();
    const policy = RATE_LIMIT_POLICIES[policyName];
    const emailPolicy: RateLimitCounterPolicy | undefined =
      'email' in policy ? policy.email : undefined;

    const ip = normalizeClientIp(request.ip);
    const ipKey = rateLimitKey(this.settings.namespace, policyName, 'ip', ip);
    const email = emailTrackerFromBody(request.body);
    const emailKey =
      emailPolicy && email !== undefined
        ? rateLimitKey(
            this.settings.namespace,
            policyName,
            'email',
            ipEmailTracker(ip, email),
          )
        : undefined;

    const [ipRecord, emailRecord] = await Promise.all([
      this.increment(ipKey, policy.ip, policyName),
      emailKey && emailPolicy
        ? this.increment(emailKey, emailPolicy, policyName)
        : Promise.resolve(undefined),
    ]);

    // A fail-open record (totalHits 0) means the Redis check is incomplete:
    // allow the whole request and send no headers.
    if (
      ipRecord.totalHits === 0 ||
      (emailRecord !== undefined && emailRecord.totalHits === 0)
    ) {
      return true;
    }

    const counters: CounterResult[] = [
      { limit: policy.ip.limit, record: ipRecord },
      ...(emailRecord && emailPolicy
        ? [{ limit: emailPolicy.limit, record: emailRecord }]
        : []),
    ];

    const blocked = counters.filter((counter) => counter.record.isBlocked);
    if (blocked.length > 0) {
      // With both counters over the limit, wait until both windows reset:
      // the larger remaining time.
      const blocking = blocked.reduce((longest, counter) =>
        retrySeconds(counter) > retrySeconds(longest) ? counter : longest,
      );
      const retryAfter = retrySeconds(blocking);
      this.setHeaders(
        response,
        blocking.limit,
        0,
        blocking.record.timeToExpire,
      );
      response.setHeader(RATE_LIMIT_HEADERS.retryAfter, String(retryAfter));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Too many requests. Please wait before trying again.',
          error: 'Too Many Requests',
          errorCode: 'rate_limited',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Both counters count every request; advertise the one closest to its
    // limit (the least remaining), so a client sees the next limit to hit.
    const closest = counters.reduce((tightest, counter) =>
      remaining(counter) < remaining(tightest) ? counter : tightest,
    );
    this.setHeaders(
      response,
      closest.limit,
      remaining(closest),
      closest.record.timeToExpire,
    );
    return true;
  }

  /** Redis failures are handled by the storage (fail-open, totalHits 0). */
  private increment(
    key: string,
    counter: RateLimitCounterPolicy,
    throttlerName: string,
  ): Promise<RateLimitStorageRecord> {
    return this.storage
      .increment(
        key,
        counter.windowMs,
        counter.limit,
        counter.windowMs,
        throttlerName,
      )
      .catch(() => ({ ...UNAVAILABLE }));
  }

  private setHeaders(
    response: HeaderResponse,
    limit: number,
    remainingCount: number,
    resetSeconds: number,
  ): void {
    response.setHeader(RATE_LIMIT_HEADERS.limit, String(limit));
    response.setHeader(
      RATE_LIMIT_HEADERS.remaining,
      String(Math.max(0, remainingCount)),
    );
    response.setHeader(
      RATE_LIMIT_HEADERS.reset,
      String(Math.max(1, resetSeconds)),
    );
  }
}

function remaining(counter: CounterResult): number {
  return Math.max(0, counter.limit - counter.record.totalHits);
}

function retrySeconds(counter: CounterResult): number {
  const seconds =
    counter.record.timeToBlockExpire || counter.record.timeToExpire;
  return Math.max(1, seconds);
}
