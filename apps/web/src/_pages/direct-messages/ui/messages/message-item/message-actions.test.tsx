import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/shared/ui/tooltip";

import { MessageActions } from "./message-actions";

describe("MessageActions", () => {
  it("показывает подсказку и вызывает обработчик открытия ветки", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();

    render(
      <TooltipProvider>
        <MessageActions onOpenThread={onOpenThread} />
      </TooltipProvider>,
    );

    const trigger = screen.getByRole("button", {
      name: "Действия",
    });

    await user.hover(trigger);

    expect(await screen.findByText("Действия")).toBeVisible();

    await user.click(trigger);

    await user.click(
      await screen.findByRole("menuitem", {
        name: "Открыть ветку",
      }),
    );

    expect(onOpenThread).toHaveBeenCalledOnce();
  });
});
