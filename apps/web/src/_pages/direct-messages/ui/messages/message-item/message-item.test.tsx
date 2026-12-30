import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MessageItem } from "./message-item";
import userEvent from "@testing-library/user-event";

import { TooltipProvider } from "@/shared/ui/tooltip";

const message = {
  text: "Первая строка\nВторая строка",
  deletedAt: null,
  createdAt: new Date("2026-11-29T12:04:00").toISOString(),
};

describe("MessageItem", () => {
  it("отображает автора, инициалы, время и текст сообщения", () => {
    render(<MessageItem authorName="Максим Волков" message={message} />);

    expect(screen.getByText("Максим Волков")).toBeVisible();
    expect(screen.getByText("МВ")).toBeVisible();

    const time = screen.getByText("12:04");

    expect(time).toBeVisible();
    expect(time).toHaveAttribute("datetime", message.createdAt);

    const messageText = screen.getByText(/Первая строка/);

    expect(messageText).toBeVisible();
    expect(messageText.textContent).toBe(message.text);
    expect(messageText).toHaveClass("whitespace-pre-wrap");
  });

  it("не отображает дополнительные элементы по умолчанию", () => {
    render(<MessageItem authorName="Максим Волков" message={message} />);

    expect(screen.queryByText("· изменено")).not.toBeInTheDocument();
    expect(screen.queryByText("Упоминание вас")).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: /Открыть ветку/ }),
    ).not.toBeInTheDocument();

    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("отображает отметку редактирования и упоминание пользователя", () => {
    render(
      <MessageItem
        authorName="Максим Волков"
        message={message}
        isEdited
        isMentioned
      />,
    );

    expect(screen.getByText("· изменено")).toBeVisible();
    expect(screen.getByText("Упоминание вас")).toBeVisible();
  });

  it("отображает количество реакций", () => {
    render(
      <MessageItem
        authorName="Максим Волков"
        message={message}
        reactionCount={2}
      />,
    );

    expect(screen.getByText("2")).toBeVisible();
  });

  it("отображает реакции, количество ответов и отдельную кнопку открытия ветки", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();

    render(
      <TooltipProvider>
        <MessageItem
          authorName="Максим Волков"
          message={message}
          reactionCount={2}
          replyCount={3}
          onOpenThread={onOpenThread}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText("2")).toBeVisible();
    expect(screen.getByText("3 ответа")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Действия" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Открыть ветку" }));

    expect(onOpenThread).toHaveBeenCalledOnce();
  });

  it("выделяет выбранное сообщение", () => {
    render(
      <MessageItem
        authorName="Максим Волков"
        message={message}
        isThreadSelected
      />,
    );

    expect(screen.getByRole("article")).toHaveClass("bg-muted");
  });

  it("не выделяет обычное сообщение", () => {
    render(<MessageItem authorName="Максим Волков" message={message} />);

    expect(screen.getByRole("article")).not.toHaveClass("bg-muted");
  });

  it("отображает меню действий у сообщения без ответов", () => {
    render(
      <TooltipProvider>
        <MessageItem
          authorName="Максим Волков"
          message={message}
          onOpenThread={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(
      screen.getByRole("button", { name: "Действия" }),
    ).toBeInTheDocument();

    expect(screen.queryByText("0 ответов")).not.toBeInTheDocument();
  });
});
