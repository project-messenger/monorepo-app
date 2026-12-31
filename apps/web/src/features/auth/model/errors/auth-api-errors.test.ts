import { ApiError } from "@/shared/api";
import { describe, expect, it } from "vitest";

import {
  authErrorCodeOf,
  authServerFieldErrors,
  authStatusErrorMessage,
} from "./auth-api-errors";

function apiError(status: number, body: unknown): ApiError {
  return new ApiError(status, body, "POST /api/auth/login → " + status);
}

describe("authErrorCodeOf", () => {
  it("читает errorCode из тела ошибки", () => {
    expect(
      authErrorCodeOf(apiError(401, { errorCode: "invalid_credentials" })),
    ).toBe("invalid_credentials");
  });

  it("не читает код, если тело — не объект", () => {
    expect(authErrorCodeOf(apiError(502, "Bad Gateway"))).toBeUndefined();
    expect(authErrorCodeOf(apiError(401, undefined))).toBeUndefined();
  });

  it("возвращает undefined для не-ApiError", () => {
    expect(authErrorCodeOf(new Error("boom"))).toBeUndefined();
    expect(authErrorCodeOf(undefined)).toBeUndefined();
  });
});

describe("authStatusErrorMessage", () => {
  it("объясняет неверные данные входа", () => {
    expect(
      authStatusErrorMessage(
        apiError(401, { errorCode: "invalid_credentials" }),
      ),
    ).toBe("Неверный email или пароль");
    expect(
      authStatusErrorMessage(
        apiError(401, { errorCode: "missing_credentials" }),
      ),
    ).toBe("Неверный email или пароль");
  });

  it("объясняет превышение лимита запросов", () => {
    expect(
      authStatusErrorMessage(
        apiError(429, {
          statusCode: 429,
          errorCode: "rate_limited",
          message: "Too many requests. Please wait before trying again.",
          error: "Too Many Requests",
        }),
      ),
    ).toBe("Слишком много попыток, попробуйте позже");
  });

  it("не показывает ошибку при переключении шага", () => {
    expect(
      authStatusErrorMessage(
        apiError(403, { errorCode: "email_not_verified" }),
      ),
    ).toBeUndefined();
  });

  it("показывает общий текст при нераспознанных ошибках validation_failed", () => {
    expect(
      authStatusErrorMessage(
        apiError(400, { errorCode: "validation_failed", errors: [] }),
      ),
    ).toBe("Не удалось выполнить запрос, попробуйте ещё раз");
  });

  it("называет ошибку сервера при статусе 500 и выше", () => {
    expect(authStatusErrorMessage(apiError(500, {}))).toBe(
      "Ошибка сервера, попробуйте позже",
    );
    expect(authStatusErrorMessage(apiError(502, "Bad Gateway"))).toBe(
      "Ошибка сервера, попробуйте позже",
    );
  });

  it("предлагает повторить при прочей ApiError", () => {
    expect(authStatusErrorMessage(apiError(400, {}))).toBe(
      "Не удалось выполнить запрос, попробуйте ещё раз",
    );
    expect(authStatusErrorMessage(apiError(409, { errorCode: "other" }))).toBe(
      "Не удалось выполнить запрос, попробуйте ещё раз",
    );
  });

  it("говорит про сеть, когда ошибка не ApiError", () => {
    expect(authStatusErrorMessage(new Error("boom"))).toBe(
      "Нет сети, попробуйте позже",
    );
  });
});

describe("authServerFieldErrors", () => {
  it("переводит ошибки полей через authErrorMessage, а не текст бэкенда", () => {
    expect(
      authServerFieldErrors(
        apiError(400, {
          errorCode: "validation_failed",
          errors: [
            { path: "email", code: "invalid_format", message: "english" },
          ],
        }),
      ),
    ).toEqual({ email: "Некорректный email" });
  });

  it("собирает ошибки нескольких полей", () => {
    expect(
      authServerFieldErrors(
        apiError(400, {
          errorCode: "validation_failed",
          errors: [
            { path: "name", code: "too_small", message: "english", minimum: 2 },
            { path: "password", code: "invalid_format", message: "english" },
          ],
        }),
      ),
    ).toEqual({
      name: "Имя: минимум 2 симв.",
      password: "Пароль: неверный формат",
    });
  });

  it("не показывает undefined для ошибки длины без числа", () => {
    const fieldErrors = authServerFieldErrors(
      apiError(400, {
        errorCode: "validation_failed",
        errors: [
          { path: "name", code: "too_big", message: "english" },
          { path: "password", code: "too_small", message: "english" },
        ],
      }),
    );
    expect(fieldErrors).toBeUndefined();
  });

  it("отбрасывает поля вне name/email/password", () => {
    expect(
      authServerFieldErrors(
        apiError(400, {
          errorCode: "validation_failed",
          errors: [
            { path: "confirm", code: "too_small", message: "x", minimum: 1 },
          ],
        }),
      ),
    ).toBeUndefined();
  });

  it("объясняет занятый email", () => {
    expect(
      authServerFieldErrors(apiError(409, { errorCode: "email_taken" })),
    ).toEqual({ email: "Этот email уже занят" });
  });

  it("возвращает undefined без validation_failed или email_taken", () => {
    expect(
      authServerFieldErrors(apiError(401, { errorCode: "other" })),
    ).toBeUndefined();
    expect(authServerFieldErrors(apiError(500, {}))).toBeUndefined();
    expect(authServerFieldErrors(new Error("boom"))).toBeUndefined();
  });
});
