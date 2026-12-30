import type { LoggerService } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { envSchema } from '../config/env.schema.js';
import { operations } from './request-context.js';

// Only records built from routing metadata and measurements can carry fields.
export class OperationLog {
  constructor(
    readonly fields: {
      durationMs: number;
      status?: number;
      result?: string;
    },
  ) {}
}

// Existing application warnings can include driver messages, addresses and IDs.
// Keep only a known diagnostic prefix, never the interpolated part or stack.
const diagnostics = [
  'Could not send the verification code',
  'Could not send the account-exists email',
  'Could not send the password reset link',
  'Could not check the password reset limit',
  'Could not delete older password reset links',
  'Could not send invitation',
  'Could not store the email status',
  'GitHub sign-in failed',
  'GitHub account link failed',
  'GitHub webhook processing failed',
  'Redis rate limit check failed',
  'Redis GitHub OAuth state',
  'Redis publish failed',
  'Redis pub connection',
  'Redis sub connection',
  'Could not check the session',
  'Could not read the conversations',
  'Could not read the projects',
  'Could not re-check',
  'Could not reconcile',
  'Could not backfill',
  'Deferring channel backfill',
  'Deferring task discussion backfill',
  'Could not put the sockets of a returning member into the conversation rooms',
  'Could not take the sockets of a removed member out of the conversation rooms',
  'Could not refresh read state',
  'message:send failed',
  'message:sync failed',
  'message:new local delivery failed',
  'message:new remote delivery failed',
  'message:updated local delivery failed',
  'message:updated remote delivery failed',
  'typing:set failed',
  'Nest application successfully started',
];

function describeFailure(message: unknown): string {
  if (
    typeof message === 'string' &&
    /^Project \S+ has no open default channel:/.test(message)
  ) {
    return 'Project has no open default channel: the name is taken by a closed channel';
  }
  if (message instanceof DrizzleQueryError) {
    const cause: unknown = message.cause;
    if (
      cause instanceof Error &&
      'code' in cause &&
      typeof cause.code === 'string' &&
      /^[0-9A-Z]{5}$/.test(cause.code)
    ) {
      return 'Database query failed (SQLSTATE ' + cause.code + ')';
    }
    return 'Database query failed';
  }
  if (message instanceof TypeError) return 'TypeError';
  if (message instanceof RangeError) return 'RangeError';
  if (message instanceof SyntaxError) return 'SyntaxError';
  if (
    message instanceof Error &&
    message.message.startsWith('Config validation error:')
  ) {
    const issues = message.message
      .slice('Config validation error:'.length)
      .trimStart()
      .split('\n');
    const keys = Object.keys(envSchema.shape).filter((key) =>
      issues.some((issue) => issue.startsWith(key + ':')),
    );
    return 'Config validation error: ' + keys.join(', ');
  }
  return message instanceof Error ? 'Exception' : 'Operation failed';
}

export class ApplicationLogger implements LoggerService {
  log(message: unknown, ...args: unknown[]) {
    this.write('info', message, args);
  }
  warn(message: unknown, ...args: unknown[]) {
    this.write('warn', message, args);
  }
  error(message: unknown, ...args: unknown[]) {
    this.write('error', message, args);
  }
  fatal(message: unknown, ...args: unknown[]) {
    this.write('fatal', message, args);
  }

  private write(level: string, message: unknown, args: unknown[]) {
    const context = operations.getStore();
    const source = args.at(-1);
    const module =
      typeof source === 'string' && /^[A-Za-z][A-Za-z0-9]{0,80}$/.test(source)
        ? source
        : (context?.module ?? 'Nest');
    const diagnostic =
      typeof message === 'string'
        ? diagnostics.find((prefix) => message.startsWith(prefix))
        : undefined;
    if (level === 'info' && !(message instanceof OperationLog) && !diagnostic)
      return;
    const record = {
      timestamp: new Date().toISOString(),
      level,
      module,
      operation: context?.operation ?? 'system',
      requestId: context?.requestId,
      method: context?.method,
      route: context?.route,
      ...(message instanceof OperationLog
        ? message.fields
        : { message: diagnostic ?? describeFailure(message) }),
    };
    process.stdout.write(JSON.stringify(record) + '\n');
  }
}
