import { format, isSameDay, isSameYear, subDays } from "date-fns";
import { ru } from "date-fns/locale";

import type { DirectMessageUser, MessagePage, User } from "@/shared/api";

import type { MessageListEntry } from "../ui/messages/message-list/message-list";
import { getMessageAuthorName } from "./get-message-author-name";

/** Формирует подпись разделителя сообщений по датам. */
function getDateLabel(date: Date, today: Date): string {
  const dayLabel = format(date, "d MMMM", { locale: ru });

  if (isSameDay(date, today)) {
    return `Сегодня, ${dayLabel}`;
  }

  if (isSameDay(date, subDays(today, 1))) {
    return `Вчера, ${dayLabel}`;
  }

  return isSameYear(date, today)
    ? dayLabel
    : format(date, "d MMMM yyyy", { locale: ru });
}

type MessageListOptions = {
  parentId?: string | null;
  openThreadId?: string | null;
  onOpenThread?: (messageId: string) => void;
};

/** Преобразует страницы истории переписки или ветки в элементы списка. */
function buildMessageListEntries(
  pages: readonly MessagePage[],
  currentUser: User | null | undefined,
  otherUser: DirectMessageUser,
  today = new Date(),
  options: MessageListOptions = {},
): MessageListEntry[] {
  const { parentId = null, openThreadId, onOpenThread } = options;

  const isThread = parentId !== null;

  const messages = [...pages]
    .reverse()
    .flatMap((page) => page.messages)
    .filter((message) => message.parentId === parentId);

  const entries: MessageListEntry[] = [];
  let previousDateKey: string | undefined;

  for (const message of messages) {
    const date = new Date(message.createdAt);
    const dateKey = format(date, "yyyy-MM-dd");

    if (dateKey !== previousDateKey) {
      entries.push({
        type: "date",
        id: `date-${dateKey}`,
        label: getDateLabel(date, today),
      });

      previousDateKey = dateKey;
    }

    const userMessageVariant =
      message.userId === currentUser?.id
        ? "outgoing-message"
        : "incoming-message";

    const canOpenThread =
      !isThread &&
      !!currentUser &&
      (message.kind === "user" || message.kind === "integration") &&
      ((otherUser.isMember && message.deletedAt === null) ||
        message.replyCount > 0);

    entries.push({
      type: "message",
      id: message.id,
      item: {
        variant:
          isThread || message.kind === "system" || !currentUser
            ? "message"
            : userMessageVariant,
        authorName:
          message.kind === "integration"
            ? "Интеграция"
            : getMessageAuthorName(message.userId, currentUser, otherUser),
        message,
        replyCount: isThread ? 0 : message.replyCount,
        isThreadSelected: !isThread && message.id === openThreadId,
        onOpenThread:
          canOpenThread && onOpenThread
            ? () => onOpenThread(message.id)
            : undefined,
      },
    });
  }

  return entries;
}

export { buildMessageListEntries };
