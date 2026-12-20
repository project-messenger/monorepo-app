import { ApiError } from "@/shared/api";
import { MESSAGE_TEXT_MAX_LENGTH } from "@app/shared";
import type { ZodError } from "zod";

const DIRECT_MESSAGE_UNAVAILABLE_MESSAGE =
  "Переписка не найдена или недоступна";

type DirectMessageQueryError = {
  message: string;
  canRetry: boolean;
};

/** Определяет текст ошибки загрузки переписки и возможность повторного запроса. */
function getDirectMessageQueryError(error: unknown): DirectMessageQueryError {
  if (!(error instanceof ApiError)) {
    return {
      message: "Нет сети, попробуйте позже",
      canRetry: true,
    };
  }

  switch (error.status) {
    case 400:
      return {
        message: "Некорректный запрос",
        canRetry: false,
      };

    case 401:
      return {
        message: "Сессия истекла, войдите заново",
        canRetry: false,
      };

    case 404:
      return {
        message: DIRECT_MESSAGE_UNAVAILABLE_MESSAGE,
        canRetry: false,
      };

    default:
      if (error.status >= 500) {
        return {
          message: "Ошибка сервера, попробуйте позже",
          canRetry: true,
        };
      }

      return {
        message: "Не удалось загрузить данные",
        canRetry: false,
      };
  }
}

/** Определяет текст ошибки валидации сообщения. */
function getMessageTextValidationError(error: ZodError): string | undefined {
  if (error.issues.some((issue) => issue.code === "too_big")) {
    return `Максимальная длина сообщения — ${MESSAGE_TEXT_MAX_LENGTH} символов`;
  }

  if (error.issues.some((issue) => issue.code === "custom")) {
    return "Сообщение содержит недопустимые символы";
  }

  return undefined;
}

export {
  DIRECT_MESSAGE_UNAVAILABLE_MESSAGE,
  getDirectMessageQueryError,
  getMessageTextValidationError,
};
