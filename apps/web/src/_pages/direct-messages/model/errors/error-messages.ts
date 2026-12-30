import { ApiError } from "@/shared/api";
import { MESSAGE_TEXT_MAX_LENGTH } from "@app/shared";
import type { ZodError } from "zod";
import type { SendMessageResult } from "@/entities/conversation";

const DIRECT_MESSAGE_UNAVAILABLE_MESSAGE =
  "Переписка не найдена или недоступна";

type DirectMessageQueryError = {
  message: string;
  canRetry: boolean;
};

/** Определяет текст ошибки загрузки переписки и возможность повторного запроса. */
function getDirectMessageQueryError(
  error: unknown,
  scope: "conversation" | "thread" = "conversation",
): DirectMessageQueryError {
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

    case 403:
    case 404:
      return {
        message:
          scope === "thread"
            ? "Ветка не найдена или недоступна"
            : DIRECT_MESSAGE_UNAVAILABLE_MESSAGE,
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

/** Определяет текст ошибки или неподтверждённой отправки. */
function getMessageSendError(
  result: Exclude<SendMessageResult, { status: "sent" }> | undefined,
  hasPendingMessage: boolean,
): string | undefined {
  if (!result) {
    return hasPendingMessage
      ? "Сохранение сообщения не подтверждено"
      : undefined;
  }

  if (result.status === "cancelled") {
    return "Отправка прервана. Сохранение сообщения не подтверждено";
  }

  switch (result.reason) {
    case "connection_unavailable":
      return "Нет соединения с сервером";

    case "ack_failed":
      return "Не удалось получить подтверждение отправки";

    case "unavailable":
      return "Сервер временно недоступен";

    case "invalid_payload":
      return "Сервер отклонил запрос на отправку сообщения";

    case "not_found":
      return DIRECT_MESSAGE_UNAVAILABLE_MESSAGE;

    case "read_only":
      return "Переписка доступна только для чтения";

    case "rate_limited":
      return "Слишком частые сообщения, попробуйте позже";
  }
}

export {
  DIRECT_MESSAGE_UNAVAILABLE_MESSAGE,
  getDirectMessageQueryError,
  getMessageTextValidationError,
  getMessageSendError,
};
