import type { z } from "zod";
import { ApiError } from "@/shared/api";

// Сообщения для страниц «Команда и доступ» и «Пространства»: у мутаций и
// запросов тут разные причины падения, но тексты общие.

/** Что показать, когда запрос списка или данных пространства упал. */
function queryErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Сессия истекла, войдите заново";
    if (error.status === 403) return "Недостаточно прав";
    if (error.status === 404) return "Пространство не найдено";
    if (error.status >= 500) return "Ошибка сервера, попробуйте позже";

    return "Не удалось загрузить данные";
  }

  return "Нет сети, попробуйте позже";
}

type ErrorBody = {
  message?: string;
  errorCode?: string;
};

function errorCodeOf(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;

  return (body as ErrorBody).errorCode;
}

/** Что показать, когда мутация (приглашение, роль, удаление) упала. */
function mutationErrorMessage(error: unknown): string {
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

type ValidationIssue = Parameters<
  NonNullable<z.core.ParseContext<z.core.$ZodIssue>["error"]>
>[0];

// Заголовки полей формы приглашения для текстов проверок контракта.
const inviteFieldTitles: Readonly<Record<string, string>> = {
  email: "Почта",
  role: "Роль",
};

// Тексты для проверок контракта `CreateInvitationRequest` (max 254, regex,
// enum роли): подключается через `inviteMemberResolver`, поэтому форма не
// увидит английский текст Zod.
function inviteErrorMessage(issue: ValidationIssue): string | undefined {
  const field = String(issue.path?.[0] ?? "");
  if (field === "role" && issue.code === "invalid_value")
    return "Выберите роль";

  const label = inviteFieldTitles[field];
  if (!label) return undefined;

  switch (issue.code) {
    case "too_big":
      return `${label}: максимум ${issue.maximum} симв.`;
    case "invalid_format":
      return "Некорректная почта";
    default:
      return undefined;
  }
}

export { queryErrorMessage, mutationErrorMessage, inviteErrorMessage };
