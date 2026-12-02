import { ApiError } from "@/shared/api";

// Сообщения для страниц «Команда и доступ» и «Пространства»: у мутаций и
// запросов тут разные причины падения, но тексты общие.

/** Что показать, когда запрос списка или данных пространства упал. */
export function queryErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Сессия истекла, войдите заново";
    if (error.status === 403) return "Недостаточно прав";
    if (error.status === 404) return "Пространство не найдено";
    if (error.status >= 500) return "Ошибка сервера, попробуйте позже";

    return "Не удалось загрузить данные";
  }

  return "Нет сети, попробуйте позже";
}

interface ErrorBody {
  message?: string;
  errorCode?: string;
}

function errorCodeOf(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;

  return (body as ErrorBody).errorCode;
}

/** Что показать, когда мутация (приглашение, роль, удаление) упала. */
export function mutationErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Нет сети, попробуйте позже";

  switch (errorCodeOf(error.body)) {
    case "already_member":
      return "Пользователь уже участник пространства";
    case "invitation_pending":
      return "Приглашение уже отправлено, сначала отзовите его";
    case "validation_failed":
      return "Проверьте данные формы";
    default:
      break;
  }

  switch (error.status) {
    case 401:
      return "Сессия истекла, войдите заново";
    case 403:
      return "Недостаточно прав для этого действия";
    case 404:
      return "Запись не найдена, обновите страницу";
    case 409:
      return "Изменение не применилось, обновите страницу";
    default:
      if (error.status >= 500) return "Ошибка сервера, попробуйте позже";

      return "Не удалось выполнить действие";
  }
}
