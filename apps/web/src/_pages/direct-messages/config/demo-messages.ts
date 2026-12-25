import type { MessageListEntry } from "../ui/messages/message-list/message-list";

/** Демонстрационные данные основной переписки. */
const DIRECT_MESSAGE_DEMO_ENTRIES: MessageListEntry[] = [
  {
    type: "date",
    id: "date-1",
    label: "Сегодня, 29 ноября",
  },
  {
    type: "message",
    id: "message-1",
    item: {
      variant: "incoming-message",
      authorName: "Максим Волков",
      message: {
        text: "Привет! Посмотрел макет лички — предлагаю открывать ветку панелью справа, как в каналах.",
        createdAt: "2026-11-29T09:04:00.000Z",
      },
    },
  },
  {
    type: "message",
    id: "message-2",
    item: {
      variant: "outgoing-message",
      authorName: "Анна Смирнова",
      message: {
        text: "Согласна. Зафиксировала правила:\n• ответы — внутри ветки;\n• основная переписка остаётся на экране.",
        createdAt: "2026-11-29T09:06:00.000Z",
      },
      isEdited: true,
      reactionCount: 2,
    },
  },
  {
    type: "unread",
    id: "unread-1",
  },
  {
    type: "message",
    id: "message-3",
    item: {
      variant: "incoming-message",
      authorName: "Максим Волков",
      message: {
        text: "@Анна, в сайдбаре непрочитанные лички подсвечиваем бейджем. Ветка — только для участников диалога.",
        createdAt: "2026-11-29T09:08:00.000Z",
      },
      isMentioned: true,
      reactionCount: 2,
      replyCount: 3,
      isThreadSelected: true,
    },
  },
  {
    type: "message",
    id: "message-4",
    item: {
      variant: "outgoing-message",
      authorName: "Анна Смирнова",
      message: {
        text: "Ок, добавлю статус «В сети» и «печатает…».\nОсновная переписка остаётся видимой.",
        createdAt: "2026-11-29T09:09:00.000Z",
      },
    },
  },
];

/** Демонстрационные данные ветки обсуждения. */
const THREAD_DEMO_ENTRIES: MessageListEntry[] = [
  {
    type: "message",
    id: "thread-message-1",
    item: {
      authorName: "Максим Волков",
      message: {
        text: "@Анна, в сайдбаре непрочитанные лички подсвечиваем бейджем. Ветка — только для участников диалога.",
        createdAt: "2026-11-29T09:08:00.000Z",
      },
    },
  },
  {
    type: "thread-replies",
    id: "thread-replies-1",
    count: 3,
  },
  {
    type: "message",
    id: "thread-message-2",
    item: {
      authorName: "Анна Смирнова",
      message: {
        text: "Тогда ветка наследует участников лички — третьих не добавим.",
        createdAt: "2026-11-29T09:10:00.000Z",
      },
    },
  },
  {
    type: "message",
    id: "thread-message-3",
    item: {
      authorName: "Максим Волков",
      message: {
        text: "Верно. Здесь только мы с тобой. Для групповых обсуждений — каналы.",
        createdAt: "2026-11-29T09:11:00.000Z",
      },
    },
  },
  {
    type: "message",
    id: "thread-message-4",
    item: {
      authorName: "Анна Смирнова",
      message: {
        text: "Принято, беру в работу.",
        createdAt: "2026-11-29T09:12:00.000Z",
      },
    },
  },
];

export { DIRECT_MESSAGE_DEMO_ENTRIES, THREAD_DEMO_ENTRIES };
