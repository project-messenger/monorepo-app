import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";

function TooltipExample() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger>Меню</TooltipTrigger>
        <TooltipContent>Действия</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

describe("Tooltip", () => {
  it("показывает подсказку при наведении", async () => {
    const user = userEvent.setup();

    render(<TooltipExample />);

    expect(screen.queryByText("Действия")).not.toBeInTheDocument();

    await user.hover(screen.getByRole("button", { name: "Меню" }));

    expect(await screen.findByText("Действия")).toBeVisible();
  });

  it("показывает подсказку при получении фокуса с клавиатуры", async () => {
    const user = userEvent.setup();

    render(<TooltipExample />);

    await user.tab();

    expect(screen.getByRole("button", { name: "Меню" })).toHaveFocus();

    expect(await screen.findByText("Действия")).toBeVisible();
  });
});
