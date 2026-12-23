import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MessageComposer } from "./message-composer";

describe("MessageComposer — состояние отправки", () => {
  it("блокирует поле ввода и показывает спиннер до завершения отправки", () => {
    const props = {
      placeholder: "Сообщение…",
      value: "Новое сообщение",
      onValueChange: vi.fn(),
      onSend: vi.fn(),
      canSend: true,
    };

    const { rerender } = render(<MessageComposer {...props} />);

    const textarea = screen.getByRole("textbox", {
      name: "Сообщение…",
    });

    const button = screen.getByRole("button", {
      name: "Отправить сообщение",
    });

    expect(textarea).toBeEnabled();
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("aria-busy", "false");

    rerender(<MessageComposer {...props} canSend={false} disabled isSending />);

    expect(textarea).toBeDisabled();
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");

    expect(
      within(button).getByRole("status", { hidden: true }),
    ).toBeInTheDocument();

    rerender(<MessageComposer {...props} value="" canSend={false} />);

    expect(textarea).toBeEnabled();
    expect(textarea).toHaveValue("");
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "false");

    expect(
      within(button).queryByRole("status", { hidden: true }),
    ).not.toBeInTheDocument();
  });
});
