import { ApiError } from "@/shared/api";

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

export { DIRECT_MESSAGE_UNAVAILABLE_MESSAGE, getDirectMessageQueryError };
