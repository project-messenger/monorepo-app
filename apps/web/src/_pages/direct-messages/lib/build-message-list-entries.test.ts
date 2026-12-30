import { describe, expect, it } from "vitest";

import type {
  DirectMessageUser,
  Message,
  MessagePage,
  User,
} from "@/shared/api";

import { buildMessageListEntries } from "./build-message-list-entries";
import { getMessageAuthorName } from "./get-message-author-name";

const currentUser: User = {
  id: "user-1",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const otherUser: DirectMessageUser = {
  id: "user-2",
  name: "Максим Волков",
  isMember: true,
};

const today = new Date(2026, 11, 18, 12);

function createMessage(seq: string, userId: string, date: Date): Message {
  return {
    id: `message-${seq}`,
    conversationId: "conversation-1",
    seq,
    changeSeq: seq,
    clientId: `client-${seq}`,
    kind: "user",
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
    createdAt: date.toISOString(),
  };
}

describe("getMessageAuthorName", () => {
  it("определяет имя текущего пользователя", () => {
    expect(getMessageAuthorName(currentUser.id, currentUser, otherUser)).toBe(
      currentUser.name,
    );
  });

  it("определяет имя собеседника", () => {
    expect(getMessageAuthorName(otherUser.id, currentUser, otherUser)).toBe(
      otherUser.name,
    );
  });

  it("обрабатывает неизвестного автора", () => {
    expect(getMessageAuthorName("unknown", currentUser, otherUser)).toBe(
      "Неизвестный пользователь",
    );
  });
});

describe("buildMessageListEntries", () => {
  it("возвращает пустой список при отсутствии истории", () => {
    expect(buildMessageListEntries([], currentUser, otherUser, today)).toEqual(
      [],
    );
  });

  it("объединяет страницы в хронологическом порядке без повторения даты", () => {
    const pages: MessagePage[] = [
      {
        messages: [createMessage("3", currentUser.id, today)],
        hasMore: true,
        lastChangeSeq: "3",
      },
      {
        messages: [
          createMessage("1", otherUser.id, new Date(2026, 11, 17, 12)),
          createMessage("2", otherUser.id, today),
        ],
        hasMore: false,
        lastChangeSeq: "3",
      },
    ];

    const entries = buildMessageListEntries(
      pages,
      currentUser,
      otherUser,
      today,
    );

    expect(entries.map((entry) => entry.id)).toEqual([
      "date-2026-12-17",
      "message-1",
      "date-2026-12-18",
      "message-2",
      "message-3",
    ]);

    expect(entries.filter((entry) => entry.type === "date")).toEqual([
      {
        type: "date",
        id: "date-2026-12-17",
        label: "Вчера, 17 декабря",
      },
      {
        type: "date",
        id: "date-2026-12-18",
        label: "Сегодня, 18 декабря",
      },
    ]);

    expect(pages[0].messages[0].id).toBe("message-3");
  });

  it("исключает ответы веток и их разделители дат из основной ленты", () => {
    const rootMessage = createMessage(
      "1",
      otherUser.id,
      new Date(2026, 11, 16, 12),
    );

    const replyMessage: Message = {
      ...createMessage("2", currentUser.id, new Date(2026, 11, 17, 12)),
      parentId: rootMessage.id,
      replyToMessageId: null,
      replyTo: null,
    };

    const pages: MessagePage[] = [
      {
        messages: [
          rootMessage,
          replyMessage,
          createMessage("3", currentUser.id, today),
        ],
        hasMore: false,
        lastChangeSeq: "3",
      },
    ];

    const entries = buildMessageListEntries(
      pages,
      currentUser,
      otherUser,
      today,
    );

    expect(entries.map((entry) => entry.id)).toEqual([
      "date-2026-12-16",
      "message-1",
      "date-2026-12-18",
      "message-3",
    ]);

    expect(pages[0].messages).toHaveLength(3);
  });

  it("формирует историю конкретной ветки без действий открытия вложенных веток", () => {
    const rootMessage = createMessage("1", otherUser.id, today);

    const replyMessage: Message = {
      ...createMessage("2", currentUser.id, today),
      parentId: rootMessage.id,
    };

    const otherThreadReply: Message = {
      ...createMessage("3", otherUser.id, today),
      parentId: "another-root",
    };

    const pages: MessagePage[] = [
      {
        messages: [rootMessage, replyMessage, otherThreadReply],
        hasMore: false,
        lastChangeSeq: "3",
      },
    ];

    const entries = buildMessageListEntries(
      pages,
      currentUser,
      otherUser,
      today,
      {
        parentId: rootMessage.id,
      },
    );

    expect(entries.map((entry) => entry.id)).toEqual([
      "date-2026-12-18",
      "message-2",
    ]);

    expect(entries[1]).toMatchObject({
      type: "message",
      item: {
        variant: "message",
        authorName: currentUser.name,
        replyCount: 0,
        isThreadSelected: false,
        onOpenThread: undefined,
      },
    });
  });

  it.each([
    { replyCount: 0, canOpenThread: false },
    { replyCount: 1, canOpenThread: true },
  ])(
    "обрабатывает ветку удалённого сообщения с $replyCount ответами",
    ({ replyCount, canOpenThread }) => {
      const root: Message = {
        ...createMessage("1", otherUser.id, today),
        text: "",
        deletedAt: today.toISOString(),
        changeSeq: "2",
        replyCount,
      };

      const entries = buildMessageListEntries(
        [
          {
            messages: [root],
            hasMore: false,
            lastChangeSeq: "2",
          },
        ],
        currentUser,
        otherUser,
        today,
        {
          onOpenThread: () => undefined,
        },
      );

      expect(entries.find((entry) => entry.id === root.id)).toMatchObject({
        type: "message",
        item: {
          onOpenThread: canOpenThread ? expect.any(Function) : undefined,
        },
      });
    },
  );
});
