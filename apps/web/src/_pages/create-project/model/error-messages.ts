import type { z } from "zod";
import { ApiError } from "@/shared/api";

// Сообщения для страницы «Создание проекта»: тексты падения мутации и
// проверок контракта формы.

type ErrorBody = {
  message?: string;
  errorCode?: string;
};

function errorCodeOf(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;

  return (body as ErrorBody).errorCode;
}

/** Что показать, когда мутация создания проекта упала. */
function createProjectErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Нет сети, попробуйте позже";

  switch (errorCodeOf(error.body)) {
    case "validation_failed":
      return "Проверьте данные формы";
    case "already_project_member":
      return "Один из выбранных участников уже в проекте";
    case "project_key_taken":
      return "Проект с таким ключом уже есть";
    default:
      break;
  }

  // Отклонение с создателем в списке участников приходит как 400 без errorCode.
  if (error.status === 400) return "Проверьте данные формы";

  switch (error.status) {
    case 401:
      return "Сессия истекла, войдите заново";
    case 403:
      return "Недостаточно прав для создания проекта";
    // 404 значит: пространство не найдено или выбранный участник в нём уже не состоит.
    case 404:
      return "Пространство или участник не найдены, обновите список участников";
    // Эндпоинт создания может быть ещё не выпущен на сервере.
    case 501:
      return "Создание проектов пока недоступно, попробуйте позже";
    case 409:
      return "Проект не создан, обновите страницу";
    default:
      if (error.status >= 500) return "Ошибка сервера, попробуйте позже";

      return "Не удалось создать проект";
  }
}

type ValidationIssue = Parameters<
  NonNullable<z.core.ParseContext<z.core.$ZodIssue>["error"]>
>[0];

// Заголовки полей формы создания проекта для текстов проверок контракта.
const projectFieldTitles: Readonly<Record<string, string>> = {
  key: "Ключ проекта",
  name: "Название",
  description: "Описание",
};

const PROJECT_KEY_FORMAT_MESSAGE =
  "Ключ проекта: 2–10 символов A–Z и 0–9, начиная с буквы";

// Тексты для проверок контракта `CreateProjectRequest` (максимальная длина
// названия и описания): подключается через `zodResolver(schema, { error: ... })`,
// поэтому форма не увидит английский текст Zod.
function createProjectFieldErrorMessage(
  issue: ValidationIssue,
): string | undefined {
  const field = String(issue.path?.[0] ?? "");
  const label = projectFieldTitles[field];
  if (!label) return undefined;

  switch (issue.code) {
    case "too_big":
      return `${label}: максимум ${issue.maximum} симв.`;
    case "too_small":
      return `${label}: минимум ${issue.minimum} симв.`;
    case "invalid_format":
      return field === "key" ? PROJECT_KEY_FORMAT_MESSAGE : undefined;
    default:
      return undefined;
  }
}

export { createProjectErrorMessage, createProjectFieldErrorMessage };
