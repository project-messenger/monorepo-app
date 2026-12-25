import type { z } from "zod";

import { ApiError } from "@/shared/api";
import {
  ValidationErrorResponse,
  createTaskRequestChecklistItemTextMax,
  createTaskRequestDescriptionMax,
  createTaskRequestTitleMax,
} from "@/shared/api/generated/model";

// Тексты ошибок формы создания задачи: проверки контракта через
// `zodResolver(schema, { error })`, статусные тексты мутации и перевод
// серверных `errors` в ошибки полей. `item.message` с сервера сюда не
// попадает — это английский текст Zod для разработчиков.

type ValidationIssue = Parameters<
  NonNullable<z.core.ParseContext<z.core.$ZodIssue>["error"]>
>[0];

export type TaskFormServerField =
  "title" | "description" | "statusId" | "assigneeId" | "priority" | "dueDate";

export type ParsedServerFieldErrors = {
  fields: Array<{ field: TaskFormServerField; message: string }>;
  checklistMessage: string | null;
};

export function createTaskFieldErrorMessage(issue: ValidationIssue): string {
  const field = String(issue.path?.[0] ?? "");

  if (issue.code === "too_big") {
    if (field === "title") {
      return `Название: не более ${issue.maximum} симв.`;
    }
    if (field === "description") {
      return `Описание: не более ${issue.maximum} симв.`;
    }
    if (field === "checklist") {
      return `Пункт чеклиста: не более ${issue.maximum} симв.`;
    }
    return "Проверьте введённые данные";
  }

  switch (field) {
    case "dueDate":
      return "Дата должна быть в формате ГГГГ-ММ-ДД";
    case "statusId":
      return "Выберите статус из списка";
    case "assigneeId":
      return "Выберите исполнителя из участников проекта";
    case "priority":
      return "Выберите приоритет";
    case "title":
      return "Проверьте название задачи";
    case "description":
      return "Проверьте описание задачи";
    case "checklist":
      return `Проверьте пункты чеклиста (1–${createTaskRequestChecklistItemTextMax} симв.)`;
    default:
      return "Проверьте введённые данные";
  }
}

export function taskCreateFormErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "Не удалось отправить запрос. Проверьте подключение к сети и попробуйте снова.";
  }

  switch (error.status) {
    case 400:
      return "Не удалось создать задачу. Проверьте поля формы и выбранные значения.";
    case 403:
      return "У вас нет прав на создание задачи в этом проекте.";
    case 404:
      return "Проект, статус или исполнитель недоступны. Обновите данные и попробуйте снова.";
    default:
      if (error.status >= 500) {
        return "Сервер не смог создать задачу. Попробуйте ещё раз позже.";
      }
      return "Не удалось создать задачу. Попробуйте ещё раз.";
  }
}

function isTaskFormServerField(path: string): path is TaskFormServerField {
  return (
    path === "title" ||
    path === "description" ||
    path === "statusId" ||
    path === "assigneeId" ||
    path === "priority" ||
    path === "dueDate"
  );
}

function serverFieldErrorMessage(
  field: TaskFormServerField,
  code: string,
): string {
  if (code === "too_big") {
    if (field === "title") {
      return `Название: не более ${createTaskRequestTitleMax} симв.`;
    }
    if (field === "description") {
      return `Описание: не более ${createTaskRequestDescriptionMax} симв.`;
    }
    return "Проверьте введённые данные";
  }

  if (code === "too_small" && field === "title") {
    return "Введите название задачи";
  }

  switch (field) {
    case "title":
      return "Проверьте название задачи";
    case "description":
      return "Проверьте описание задачи";
    case "statusId":
      return "Выберите статус из списка";
    case "assigneeId":
      return "Выберите исполнителя — участника проекта";
    case "priority":
      return "Выберите приоритет";
    case "dueDate":
      return "Дата должна быть в формате ГГГГ-ММ-ДД, год от 0001";
  }
}

export function parseTaskServerFieldErrors(
  error: unknown,
): ParsedServerFieldErrors | null {
  if (!(error instanceof ApiError)) return null;

  const parsed = ValidationErrorResponse.safeParse(error.body);
  if (!parsed.success) return null;

  const fields: ParsedServerFieldErrors["fields"] = [];
  let checklistMessage: string | null = null;

  for (const item of parsed.data.errors) {
    if (item.path === "checklist" || item.path.startsWith("checklist.")) {
      if (item.code === "too_big") {
        checklistMessage = `Пункт чеклиста: не более ${createTaskRequestChecklistItemTextMax} симв.`;
      } else {
        checklistMessage = `Проверьте текст пунктов чеклиста (1–${createTaskRequestChecklistItemTextMax} симв.)`;
      }
      continue;
    }

    if (!isTaskFormServerField(item.path)) continue;

    fields.push({
      field: item.path,
      message: serverFieldErrorMessage(item.path, item.code),
    });
  }

  return { fields, checklistMessage };
}

export function projectLoadErrorMessage(error: unknown): string {
  if (
    error instanceof ApiError &&
    (error.status === 403 || error.status === 404)
  ) {
    return "Проект не найден или вы не состоите в нём.";
  }
  return "Не удалось загрузить проект. Попробуйте ещё раз.";
}

export function statusesLoadErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return "Проект не найден или вы не состоите в нём.";
  }
  return "Не удалось загрузить статусы проекта. Попробуйте ещё раз.";
}

export function taskCreatedToastMessage(taskKey: string): string {
  return `Задача ${taskKey} создана`;
}
