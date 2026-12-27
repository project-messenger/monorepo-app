import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/shared/api";

import { DirectMessageQueryError } from "./direct-message-query-error";

describe("DirectMessageQueryError", () => {
  it("отображает ошибку и позволяет повторить запрос", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <DirectMessageQueryError
        title="Не удалось загрузить сообщения"
        error={new ApiError(500, undefined)}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole("alert")).toBeVisible();

    expect(screen.getByText("Ошибка сервера, попробуйте позже")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it.each([403, 404])(
    "не предлагает повторный запрос при HTTP %i",
    (status) => {
      render(
        <DirectMessageQueryError
          title="Не удалось загрузить сообщения"
          error={new ApiError(status, undefined)}
          onRetry={vi.fn()}
        />,
      );

      expect(
        screen.getByText("Переписка не найдена или недоступна"),
      ).toBeVisible();

      expect(
        screen.queryByRole("button", { name: "Повторить" }),
      ).not.toBeInTheDocument();
    },
  );

  it("блокирует кнопку во время повторной загрузки", () => {
    render(
      <DirectMessageQueryError
        title="Не удалось загрузить сообщения"
        error={new ApiError(500, undefined)}
        onRetry={vi.fn()}
        isRetrying
      />,
    );

    expect(screen.getByRole("button", { name: "Загружаем…" })).toBeDisabled();
  });
});
