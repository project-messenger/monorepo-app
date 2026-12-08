import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";

function Menu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Открыть меню</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Настройки</DropdownMenuItem>
        <DropdownMenuItem onClick={() => undefined}>Выйти</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe("DropdownMenu", () => {
  it("открывается по клику и показывает пункты меню", async () => {
    render(<Menu />);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Открыть меню" }));
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Настройки" })).toBeVisible();
  });

  it("вызывает обработчик выбранного пункта и закрывает меню", async () => {
    const onSelect = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Открыть меню</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={onSelect}>Выйти</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Открыть меню" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Выйти" }),
    );

    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("закрывается по Escape", async () => {
    render(<Menu />);

    await userEvent.click(screen.getByRole("button", { name: "Открыть меню" }));
    await screen.findByRole("menu");
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
