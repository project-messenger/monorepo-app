import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { DirectMessageSendError } from "./direct-message-send-error";

describe("DirectMessageSendError", () => {
  it("отображает ошибку, исходный текст и позволяет повторить отправку", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <DirectMessageSendError
        message="Не удалось получить подтверждение отправки"
        pendingText="Первое сообщение"
        canRetry
        onRetry={onRetry}
        canDiscard
        onDiscard={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.getByText("Первое сообщение")).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: "Повторить отправку" }),
    );

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("позволяет отказаться от повтора без соединения", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();

    render(
      <DirectMessageSendError
        message="Нет соединения с сервером"
        pendingText="Первое сообщение"
        canRetry={false}
        onRetry={vi.fn()}
        canDiscard
        onDiscard={onDiscard}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Повторить отправку" }),
    ).toBeDisabled();

    const discardButton = screen.getByRole("button", {
      name: "Не повторять",
    });

    expect(discardButton).toBeEnabled();
    expect(
      screen.getByText(/При отказе от повтора черновик сохранится/),
    ).toBeVisible();

    await user.click(discardButton);

    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it("не отображает кнопки при отсутствии неподтверждённого сообщения", () => {
    render(
      <DirectMessageSendError
        message="Переписка доступна только для чтения"
        canRetry={false}
        onRetry={vi.fn()}
        canDiscard={false}
        onDiscard={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Повторить отправку" }),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Не повторять" }),
    ).not.toBeInTheDocument();
  });
});
