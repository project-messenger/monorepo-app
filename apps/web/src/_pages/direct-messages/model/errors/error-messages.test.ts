import { describe, expect, it } from "vitest";

import { ApiError } from "@/shared/api";

import {
  getDirectMessageQueryError,
  getMessageSendError,
} from "./error-messages";

describe("getDirectMessageQueryError", () => {
  it.each([
    {
      status: 400,
      message: "Некорректный запрос",
      canRetry: false,
    },
    {
      status: 401,
      message: "Сессия истекла, войдите заново",
      canRetry: false,
    },
    {
      status: 404,
      message: "Переписка не найдена или недоступна",
      canRetry: false,
    },
    {
      status: 500,
      message: "Ошибка сервера, попробуйте позже",
      canRetry: true,
    },
    {
      status: 503,
      message: "Ошибка сервера, попробуйте позже",
      canRetry: true,
    },
  ])("обрабатывает HTTP $status", ({ status, message, canRetry }) => {
    expect(getDirectMessageQueryError(new ApiError(status, undefined))).toEqual(
      {
        message,
        canRetry,
      },
    );
  });

  it("обрабатывает сетевую ошибку", () => {
    expect(
      getDirectMessageQueryError(new TypeError("Failed to fetch")),
    ).toEqual({
      message: "Нет сети, попробуйте позже",
      canRetry: true,
    });
  });
});

describe("getMessageSendError", () => {
  it("объясняет превышение лимита отправки", () => {
    expect(
      getMessageSendError({ status: "failed", reason: "rate_limited" }, false),
    ).toBe("Слишком частые сообщения, попробуйте позже");
  });
});
