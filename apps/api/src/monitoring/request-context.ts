import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

export interface Operation {
  requestId: string;
  module: string;
  operation: string;
  method?: string;
  route?: string;
  result?: 'rejected' | 'error';
  setRoute?: (route: string) => void;
}

export const operations = new AsyncLocalStorage<Operation>();

export function requestId(header?: string): string {
  return header && /^[0-9a-f]{32}$/.test(header)
    ? header
    : randomBytes(16).toString('hex');
}
