import { describe, expect, it } from "vitest";

import { authErrorMessage } from "./error-messages";

type Issue = Parameters<typeof authErrorMessage>[0];

function issue(code: string, path: (string | number)[], extra = {}) {
  return { code, path, message: "contract message", ...extra } as Issue;
}

describe("authErrorMessage", () => {
  it("называет предел для слишком короткого значения", () => {
    expect(authErrorMessage(issue("too_small", ["name"], { minimum: 2 }))).toBe(
      "Имя: минимум 2 симв.",
    );
  });

  it("называет предел для слишком длинного значения", () => {
    expect(authErrorMessage(issue("too_big", ["name"], { maximum: 100 }))).toBe(
      "Имя: максимум 100 симв.",
    );
  });

  it("берёт число из ошибки, а не из своей константы", () => {
    expect(
      authErrorMessage(issue("too_big", ["password"], { maximum: 128 })),
    ).toBe("Пароль: максимум 128 симв.");
  });

  it("объясняет неверный формат email", () => {
    expect(authErrorMessage(issue("invalid_format", ["email"]))).toBe(
      "Некорректный email",
    );
  });

  it("оставляет ошибки полей формы без перевода", () => {
    expect(
      authErrorMessage(issue("too_small", ["confirm"], { minimum: 1 })),
    ).toBeUndefined();
  });

  it("оставляет незнакомые проверки как есть", () => {
    expect(authErrorMessage(issue("custom", ["name"]))).toBeUndefined();
  });
});
