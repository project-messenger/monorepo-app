import type { ReactElement } from "react";
import {
  render as renderWithTestingLibrary,
  screen,
  within,
} from "@testing-library/react";
import { VirtuosoMockContext } from "react-virtuoso";
import { describe, expect, it } from "vitest";

import { MessageList, type MessageListEntry } from "./message-list";

const createdAt = "2026-11-29T09:04:00.000Z";

function render(element: ReactElement) {
  return renderWithTestingLibrary(element, {
    wrapper: ({ children }) => (
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 1000, itemHeight: 100 }}
      >
        {children}
      </VirtuosoMockContext.Provider>
    ),
  });
}

describe("MessageList", () => {
  it("отображает пустой список при отсутствии сообщений", () => {
    render(<MessageList />);

    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByText("Новое сообщение")).not.toBeInTheDocument();
  });

  it("отображает сообщения в переданном порядке", () => {
    const entries: MessageListEntry[] = [
      {
        type: "message",
        id: "message-1",
        item: {
          authorName: "Максим Волков",
          message: {
            text: "Первое сообщение",
            deletedAt: null,
            createdAt,
          },
        },
      },
      {
        type: "message",
        id: "message-2",
        item: {
          authorName: "Анна Смирнова",
          message: {
            text: "Второе сообщение",
            deletedAt: null,
            createdAt,
          },
        },
      },
    ];

    render(<MessageList entries={entries} />);

    const messages = screen.getAllByRole("article");

    expect(messages).toHaveLength(2);

    expect(within(messages[0]).getByText("Первое сообщение")).toBeVisible();

    expect(within(messages[1]).getByText("Второе сообщение")).toBeVisible();
  });

  it("отображает разделители даты и непрочитанных сообщений", () => {
    const entries: MessageListEntry[] = [
      {
        type: "date",
        id: "date-1",
        label: "Сегодня, 29 ноября",
      },
      {
        type: "message",
        id: "message-1",
        item: {
          authorName: "Максим Волков",
          message: {
            text: "Первое сообщение",
            deletedAt: null,
            createdAt,
          },
        },
      },
      {
        type: "unread",
        id: "unread-1",
      },
      {
        type: "message",
        id: "message-2",
        item: {
          authorName: "Анна Смирнова",
          message: {
            text: "Второе сообщение",
            deletedAt: null,
            createdAt,
          },
        },
      },
    ];

    render(<MessageList entries={entries} />);

    const dateSeparator = screen.getByText("Сегодня, 29 ноября");
    const unreadSeparator = screen.getByText("Новое сообщение");

    const [firstMessage, secondMessage] = screen.getAllByRole("article");

    expect(dateSeparator).toBeVisible();
    expect(unreadSeparator).toBeVisible();

    expect(dateSeparator.compareDocumentPosition(firstMessage)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    expect(firstMessage.compareDocumentPosition(unreadSeparator)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    expect(unreadSeparator.compareDocumentPosition(secondMessage)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("отображает разделитель ответов в ветке обсуждения", () => {
    const entries: MessageListEntry[] = [
      {
        type: "message",
        id: "thread-message-1",
        item: {
          authorName: "Максим Волков",
          message: {
            text: "Исходное сообщение",
            deletedAt: null,
            createdAt,
          },
        },
      },
      {
        type: "thread-replies",
        id: "thread-replies-1",
        count: 1,
      },
      {
        type: "message",
        id: "thread-message-2",
        item: {
          authorName: "Анна Смирнова",
          message: {
            text: "Ответ в ветке",
            deletedAt: null,
            createdAt,
          },
        },
      },
    ];

    render(<MessageList entries={entries} />);

    const separator = screen.getByText("1 ответ");
    const [parentMessage, replyMessage] = screen.getAllByRole("article");

    expect(separator).toBeVisible();

    expect(parentMessage.compareDocumentPosition(separator)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    expect(separator.compareDocumentPosition(replyMessage)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("отображает область подгрузки истории", () => {
    render(
      <MessageList header={<span>Загружаем более ранние сообщения…</span>} />,
    );

    expect(screen.getByText("Загружаем более ранние сообщения…")).toBeVisible();
  });
});
