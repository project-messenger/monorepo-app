import { describe, expect, it } from "vitest";

import type { Message, MessagePage, User } from "@/shared/api";

import { buildMessageListEntries } from "./build-message-list-entries";

const anna: User = {
  id: "user-1",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const maxim: User = {
  id: "user-2",
  name: "Максим Волков",
  email: "maxim@example.com",
};

const today = new Date(2026, 11, 20, 12);

function createMessage(seq: string, userId: string | null): Message {
  return {
    id: `message-${seq}`,
    conversationId: "conversation-1",
    seq,
    changeSeq: seq,
    clientId: `client-${seq}`,
    kind: userId === null ? "system" : "user",
    userId,
    text: `Сообщение ${seq}`,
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
    createdAt: today.toISOString(),
  };
}

const pages: MessagePage[] = [
  {
    messages: [
      createMessage("1", anna.id),
      createMessage("2", maxim.id),
      createMessage("3", null),
    ],
    hasMore: false,
    lastChangeSeq: "3",
  },
];

describe("buildMessageListEntries — варианты сообщений", () => {
  it.each([
    {
      name: "для первого пользователя",
      currentUser: anna,
      otherUser: { ...maxim, isMember: true },
      expected: ["outgoing-message", "incoming-message", "message"],
    },
    {
      name: "для второго пользователя",
      currentUser: maxim,
      otherUser: { ...anna, isMember: true },
      expected: ["incoming-message", "outgoing-message", "message"],
    },
    {
      name: "при отсутствии текущего пользователя",
      currentUser: null,
      otherUser: { ...maxim, isMember: true },
      expected: ["message", "message", "message"],
    },
  ])(
    "определяет варианты сообщений $name",
    ({ currentUser, otherUser, expected }) => {
      const entries = buildMessageListEntries(
        pages,
        currentUser,
        otherUser,
        today,
      );

      const variants = entries
        .filter((entry) => entry.type === "message")
        .map((entry) => entry.item.variant);

      expect(variants).toEqual(expected);
    },
  );
});
