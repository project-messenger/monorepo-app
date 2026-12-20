import { ApiError } from "@/shared/api";

import { authErrorMessage } from "./error-messages";

// Тексты ошибок ответа бэкенда для форм входа и регистрации: статусные сообщения
// под кнопкой отправки и ошибки отдельных полей из 400 validation_failed.
// `error.body.message` сюда никогда не попадает — это английский текст
// для разработчиков, пользователю показываем только свои строки.

type ErrorBody = {
  message?: string;
  errorCode?: string;
};

function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (typeof error.body !== "object" || error.body === null) return undefined;

  return (error.body as ErrorBody).errorCode;
}

type ValidationIssue = Parameters<typeof authErrorMessage>[0];

// Поля формы регистрации, для которых бэкенд присылает ошибки в теле 400.
const authFields = ["name", "email", "password"] as const;

type AuthField = (typeof authFields)[number];

type ServerFieldError = {
  path?: unknown;
  code?: unknown;
  message?: unknown;
  minimum?: unknown;
  maximum?: unknown;
};

/** Код ошибки из тела ответа бэкенда (`errorCode`), если тело — объект. */
export function authErrorCodeOf(error: unknown): string | undefined {
  return errorCodeOf(error);
}

// Общий текст статусной ошибки: код или поля не распознаны, но пользователь
// должен увидеть, что запрос не прошёл.
const genericStatusErrorMessage =
  "Не удалось выполнить запрос, попробуйте ещё раз";

/** Текст превышения лимита запросов (`errorCode: rate_limited`). */
export const rateLimitedErrorMessage =
  "Слишком много попыток, попробуйте позже";

/**
 * Текст статусной ошибки под кнопкой отправки. `undefined` — ошибка не про
 * тексты: переключение шага (`email_not_verified`) или ошибки полей,
 * которые показывает `authServerFieldErrors`.
 */
export function authStatusErrorMessage(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return "Нет сети, попробуйте позже";

  switch (errorCodeOf(error)) {
    case "invalid_credentials":
    case "missing_credentials":
      return "Неверный email или пароль";
    case "rate_limited":
      return rateLimitedErrorMessage;
    case "email_not_verified":
      return undefined;
    case "validation_failed":
      // Если authServerFieldErrors не распознала поля — общий текст,
      // а не пустота под кнопкой отправки.
      return authServerFieldErrors(error)
        ? undefined
        : genericStatusErrorMessage;
    default:
      break;
  }

  if (error.status >= 500) return "Ошибка сервера, попробуйте позже";

  return genericStatusErrorMessage;
}

/**
 * Ошибки полей из тела 400 (`errors: Array<{ path, code, message }>`):
 * каждый item переводится через `authErrorMessage`, чтобы форма не увидела
 * английский текст Zod. Для `email_taken` возвращаем готовый текст про email.
 */
export function authServerFieldErrors(
  error: unknown,
): Partial<Record<AuthField, string>> | undefined {
  if (!(error instanceof ApiError)) return undefined;

  const code = errorCodeOf(error);
  if (code === "email_taken") return { email: "Этот email уже занят" };
  if (code !== "validation_failed") return undefined;

  if (typeof error.body !== "object" || error.body === null) return undefined;
  const { errors } = error.body as { errors?: unknown };
  if (!Array.isArray(errors)) return undefined;

  const fieldErrors: Partial<Record<AuthField, string>> = {};
  for (const raw of errors) {
    const item = (raw ?? {}) as ServerFieldError;
    const field = String(item.path ?? "");
    if (!authFields.includes(field as AuthField)) continue;

    // Ошибки длины без числа в ответе не переводим: текст получился бы
    // с «undefined». Пропускаем проверку — покажется общий текст ошибки.
    if (item.code === "too_small" || item.code === "too_big") {
      const limit = item.code === "too_small" ? item.minimum : item.maximum;
      if (typeof limit !== "number" || !Number.isFinite(limit)) continue;
    }

    const message = authErrorMessage({
      ...item,
      path: [field],
    } as ValidationIssue);
    if (message) fieldErrors[field as AuthField] = message;
  }

  return Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined;
}
