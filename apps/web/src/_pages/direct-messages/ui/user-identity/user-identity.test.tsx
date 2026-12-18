import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { UserIdentity } from "./user-identity";

describe("UserIdentity", () => {
  it("отображает имя, инициалы и дополнительную информацию в шапке", () => {
    render(
      <UserIdentity name="Максим Волков" variant="header">
        <span>В сети</span>
      </UserIdentity>,
    );

    expect(
      screen.getByRole("heading", {
        name: "Максим Волков",
        level: 1,
      }),
    ).toBeVisible();

    expect(screen.getByText("МВ")).toBeVisible();
    expect(screen.getByText("В сети")).toBeVisible();
  });

  it("отображает имя, инициалы, метаданные и содержимое сообщения", () => {
    render(
      <UserIdentity
        name="Анна Смирнова"
        variant="message"
        meta={<time>12:04</time>}
      >
        <p>Текст сообщения</p>
      </UserIdentity>,
    );

    expect(screen.getByText("Анна Смирнова")).toBeVisible();
    expect(screen.getByText("АС")).toBeVisible();
    expect(screen.getByText("12:04")).toBeVisible();
    expect(screen.getByText("Текст сообщения")).toBeVisible();

    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("отображает пользователя без дополнительного содержимого", () => {
    render(<UserIdentity name="Максим Волков" variant="message" />);

    expect(screen.getByText("Максим Волков")).toBeVisible();
    expect(screen.getByText("МВ")).toBeVisible();
  });
});
