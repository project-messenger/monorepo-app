import { describe, expect, it } from "vitest";

import {
  loginRequestEmailMax,
  loginRequestPasswordMax,
  registerRequestNameMax,
  registerRequestPasswordMax,
} from "@/shared/api/generated/model";
import { loginSchema, registerSchema } from "./schemas";

function fieldErrors(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  const errors: Record<string, string> = {};
  for (const issue of result.error?.issues ?? []) {
    const key = String(issue.path[0]);
    errors[key] ??= issue.message;
  }
  return errors;
}

describe("loginSchema", () => {
  const valid = { email: "you@company.ru", password: "secret", remember: true };

  it("принимает корректные данные и обрезает пробелы в email", () => {
    const result = loginSchema.safeParse({
      ...valid,
      email: "  you@company.ru ",
    });
    expect(result.success).toBe(true);
    expect(result.data?.email).toBe("you@company.ru");
  });

  it("различает пустой и некорректный email", () => {
    expect(
      fieldErrors(loginSchema.safeParse({ ...valid, email: "  " })),
    ).toEqual({
      email: "Введите email",
    });
    expect(
      fieldErrors(loginSchema.safeParse({ ...valid, email: "you@" })),
    ).toEqual({
      email: "Некорректный email",
    });
  });

  it("требует пароль", () => {
    expect(
      fieldErrors(loginSchema.safeParse({ ...valid, password: "" })),
    ).toEqual({
      password: "Введите пароль",
    });
  });

  it("не отправляет remember в теле запроса", () => {
    expect(loginSchema.parse(valid)).toEqual({
      email: "you@company.ru",
      password: "secret",
    });
  });

  it("ограничивает длину email по контракту", () => {
    expect(
      fieldErrors(
        loginSchema.safeParse({
          ...valid,
          email: "a".repeat(loginRequestEmailMax + 3) + "@company.ru",
        }),
      ),
    ).toEqual({
      email: "Слишком длинный email",
    });
  });

  it("ограничивает длину пароля по контракту", () => {
    expect(
      fieldErrors(
        loginSchema.safeParse({
          ...valid,
          password: "a".repeat(loginRequestPasswordMax + 1),
        }),
      ),
    ).toEqual({
      password: "Пароль — максимум 128 символов",
    });
  });
});

describe("registerSchema", () => {
  const valid = {
    name: "Иван",
    email: "you@company.ru",
    password: "password1",
    confirm: "password1",
    terms: true,
  };

  it("принимает корректные данные", () => {
    expect(registerSchema.safeParse(valid).success).toBe(true);
  });

  it("сообщает обо всех пустых полях сразу", () => {
    const result = registerSchema.safeParse({
      name: " ",
      email: "",
      password: "",
      confirm: "",
      terms: false,
    });
    expect(fieldErrors(result)).toEqual({
      name: "Введите имя",
      email: "Введите email",
      password: "Введите пароль",
      confirm: "Повторите пароль",
      terms: "Нужно принять условия",
    });
  });

  it("просит повторить пароль, а не пишет, что пароли не совпадают", () => {
    expect(
      fieldErrors(registerSchema.safeParse({ ...valid, confirm: "" })),
    ).toEqual({ confirm: "Повторите пароль" });
  });

  it("требует имя не короче 2 символов", () => {
    expect(
      fieldErrors(registerSchema.safeParse({ ...valid, name: " И " })),
    ).toEqual({ name: "Имя — минимум 2 символа" });
  });

  it("требует минимум 8 символов в пароле", () => {
    expect(
      fieldErrors(
        registerSchema.safeParse({
          ...valid,
          password: "short",
          confirm: "short",
        }),
      ),
    ).toEqual({ password: "Минимум 8 символов" });
  });

  it("сверяет пароли, даже если другие поля невалидны", () => {
    const result = registerSchema.safeParse({
      ...valid,
      name: "",
      confirm: "password2",
    });
    expect(fieldErrors(result)).toEqual({
      name: "Введите имя",
      confirm: "Пароли не совпадают",
    });
  });

  it("отправляет на бэкенд только поля контракта", () => {
    expect(registerSchema.parse(valid)).toEqual({
      name: "Иван",
      email: "you@company.ru",
      password: "password1",
    });
  });

  it("ограничивает длину имени по контракту", () => {
    expect(
      registerSchema.safeParse({
        ...valid,
        name: "И".repeat(registerRequestNameMax),
      }).success,
    ).toBe(true);
    expect(
      fieldErrors(
        registerSchema.safeParse({
          ...valid,
          name: "И".repeat(registerRequestNameMax + 1),
        }),
      ),
    ).toEqual({
      name: "Имя — максимум 100 символов",
    });
  });

  it("ограничивает длину пароля на регистрации", () => {
    expect(
      fieldErrors(
        registerSchema.safeParse({
          ...valid,
          password: "a".repeat(registerRequestPasswordMax + 1),
          confirm: "a".repeat(registerRequestPasswordMax + 1),
        }),
      ),
    ).toEqual({
      password: "Пароль — максимум 128 символов",
    });
  });
});
