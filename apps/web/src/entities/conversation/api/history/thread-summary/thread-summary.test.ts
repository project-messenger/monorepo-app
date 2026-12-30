import type { Message } from "@app/shared";
import { describe, expect, it } from "vitest";

import {
  createThreadSummaryState,
  updateThreadSummary,
} from "./thread-summary";

const conversationId = "conversation-1";
const firstUserId = "user-1";
const secondUserId = "user-2";

function createMessage(seq: string): Message {
  return {
    id: seq,
    conversationId,
    seq,
    changeSeq: seq,
    clientId: crypto.randomUUID(),
    kind: "user",
    userId: firstUserId,
    text: "Сообщение",
    mentions: [],
    reactions: [],
    savedFrom: null,
    editedAt: null,
    deletedAt: null,
    parentId: null,
    replyToMessageId: null,
    replyTo: null,
    replyCount: 0,
    lastReplyAt: null,
    replyParticipantIds: [],
    threadSubscribed: false,
    threadUnreadCount: 0,
    createdAt: "2026-12-19T10:00:00.000Z",
  };
}

function createReply(seq: string): Message {
  return {
    ...createMessage(seq),
    parentId: "5",
    createdAt: "2026-12-19T11:00:00.000Z",
  };
}

describe("updateThreadSummary", () => {
  it("добавляет новый ответ только один раз", () => {
    const state = createThreadSummaryState(createMessage("5"), "10");

    const reply = createReply("11");

    const first = updateThreadSummary(state, [reply]);

    const repeated = updateThreadSummary(first.state, [reply, reply]);

    expect(first.summary.replyCount).toBe(1);

    expect(repeated.summary).toEqual(first.summary);

    expect(repeated.state).toBe(first.state);
  });

  it("не учитывает ответы, уже включённые в серверный снимок", () => {
    const root: Message = {
      ...createMessage("5"),
      replyCount: 2,
      lastReplyAt: "2026-12-19T11:00:00.000Z",
      replyParticipantIds: [firstUserId],
    };

    const state = createThreadSummaryState(root, "10");

    const result = updateThreadSummary(state, [
      {
        ...createReply("9"),
        changeSeq: "12",
      },
    ]);

    expect(result.summary.replyCount).toBe(2);

    expect(result.state).toBe(state);
  });

  it("сохраняет уникальных участников в порядке последних ответов", () => {
    const state = createThreadSummaryState(createMessage("5"), "10");

    const result = updateThreadSummary(state, [
      createReply("13"),
      {
        ...createReply("12"),
        userId: secondUserId,
      },
      createReply("11"),
    ]);

    expect(result.summary).toEqual({
      replyCount: 3,
      lastReplyAt: "2026-12-19T11:00:00.000Z",
      replyParticipantIds: [firstUserId, secondUserId],
    });

    expect(result.needsRefresh).toBe(false);
  });

  it("не учитывает ответы другой ветки и переписки", () => {
    const state = createThreadSummaryState(createMessage("5"), "10");

    const result = updateThreadSummary(state, [
      {
        ...createReply("11"),
        parentId: "6",
      },
      {
        ...createReply("12"),
        conversationId: "conversation-2",
      },
    ]);

    expect(result.summary.replyCount).toBe(0);
  });

  it("запрашивает уточнение сводки при неоднозначном порядке участников", () => {
    const root: Message = {
      ...createMessage("5"),
      replyCount: 1,
      lastReplyAt: "2026-12-19T12:00:00.000Z",
      replyParticipantIds: [firstUserId],
    };

    const state = createThreadSummaryState(root, "10");

    const result = updateThreadSummary(state, [
      {
        ...createReply("11"),
        userId: secondUserId,
      },
    ]);

    expect(result.summary.replyCount).toBe(2);

    expect(result.summary.lastReplyAt).toBe(root.lastReplyAt);

    expect(result.needsRefresh).toBe(true);
  });
});
