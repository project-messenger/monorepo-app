import { pgEnum } from 'drizzle-orm/pg-core';
import { ConversationKindSchema } from './conversations.schema.js';

/**
 * What a conversation is (ADR-0019, ADR-0025, ADR-0036): a direct message,
 * project channel, group, personal self chat or task discussion. Kept in this
 * file of its own, not in conversations.table.ts, so tasks.table.ts can use
 * the enum without a circular import (the conversations table points at tasks
 * for a task discussion).
 */
export const conversationKind = pgEnum(
  'conversation_kind',
  ConversationKindSchema.enum,
);
