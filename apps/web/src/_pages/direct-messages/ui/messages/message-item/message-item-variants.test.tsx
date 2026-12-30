import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MessageItem } from "./message-item";

const message = {
  text: "Новое сообщение",
  deletedAt: null,
  createdAt: new Date("2026-12-20T12:04:00").toISOString(),
};

describe("MessageItem — варианты оформления", () => {
  it.each([
    {
      name: "входящее",
      variant: "incoming-message",
      alignment: "mr-auto",
      background: "bg-muted",
    },
    {
      name: "исходящее",
      variant: "outgoing-message",
      alignment: "ml-auto",
      background: "bg-primary/15",
    },
  ] as const)(
    "корректно оформляет $name сообщение",
    ({ variant, alignment, background }) => {
      render(
        <MessageItem
          variant={variant}
          authorName="Максим Волков"
          message={message}
        />,
      );

      const article = screen.getByRole("article");
      const messageText = screen.getByText(message.text);
      const bubble = messageText.parentElement;
      const time = screen.getByText("12:04");

      expect(article).toHaveClass(alignment, "w-fit", "max-w-[80%]");

      expect(bubble).toHaveClass(background);

      if (variant === "outgoing-message") {
        expect(bubble?.parentElement).toHaveClass("flex-row-reverse");
      } else {
        expect(bubble?.parentElement).not.toHaveClass("flex-row-reverse");
      }

      expect(time).toBeVisible();

      expect(messageText.compareDocumentPosition(time)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    },
  );
});
