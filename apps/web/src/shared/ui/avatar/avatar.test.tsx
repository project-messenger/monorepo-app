import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Avatar, AvatarFallback, AvatarImage } from "./avatar";

describe("Avatar", () => {
  it("показывает инициалы при отсутствии фотографии", () => {
    render(
      <Avatar>
        <AvatarFallback>МВ</AvatarFallback>
      </Avatar>,
    );

    expect(screen.getByText("МВ")).toBeVisible();
  });

  it("показывает резервное содержимое, если источник фотографии не задан", () => {
    render(
      <Avatar>
        <AvatarImage alt="Максим Волков" />
        <AvatarFallback>МВ</AvatarFallback>
      </Avatar>,
    );

    expect(screen.getByText("МВ")).toBeVisible();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("по умолчанию использует стандартный размер", () => {
    render(
      <Avatar role="img" aria-label="Максим Волков">
        <AvatarFallback>МВ</AvatarFallback>
      </Avatar>,
    );

    const avatar = screen.getByRole("img", {
      name: "Максим Волков",
    });

    expect(avatar).toHaveAttribute("data-size", "default");
    expect(avatar).toHaveClass("size-9");
  });

  it.each([
    ["sm", "size-6"],
    ["default", "size-9"],
    ["lg", "size-10"],
  ] as const)("поддерживает размер %s", (size, sizeClass) => {
    render(
      <Avatar size={size} role="img" aria-label="Максим Волков">
        <AvatarFallback>МВ</AvatarFallback>
      </Avatar>,
    );

    const avatar = screen.getByRole("img", {
      name: "Максим Волков",
    });

    expect(avatar).toHaveAttribute("data-size", size);
    expect(avatar).toHaveClass(sizeClass);
    expect(avatar).toHaveClass("rounded-full");
  });

  it("добавляет className, сохраняя базовое оформление", () => {
    render(
      <Avatar className="opacity-50" role="img" aria-label="Максим Волков">
        <AvatarFallback>МВ</AvatarFallback>
      </Avatar>,
    );

    const avatar = screen.getByRole("img", {
      name: "Максим Волков",
    });

    expect(avatar).toHaveClass("opacity-50");
    expect(avatar).toHaveClass("rounded-full", "size-9");
  });
});
