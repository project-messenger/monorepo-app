import type { FieldValues, Resolver } from "react-hook-form";
import { describe, expect, it } from "vitest";

import {
  loginResolver,
  registerResolver,
  type LoginFormValues,
  type RegisterFormValues,
} from "./schemas";

const resolverOptions = {
  fields: {},
  shouldUseNativeValidation: false,
};

// Резолвер возвращает ошибки в формате react-hook-form: `{ field: { message } }`.
async function messages<TValues extends FieldValues, TTransformed = TValues>(
  resolver: Resolver<TValues, unknown, TTransformed>,
  values: TValues,
) {
  const result = await resolver(values, undefined, resolverOptions);
  const errors = (result.errors ?? {}) as Record<
    string,
    { message?: string } | undefined
  >;
  const byField: Record<string, string> = {};
  for (const [field, error] of Object.entries(errors)) {
    if (error?.message) byField[field] = error.message;
  }
  return byField;
}

async function submit<TValues extends FieldValues, TTransformed = TValues>(
  resolver: Resolver<TValues, unknown, TTransformed>,
  values: TValues,
) {
  return resolver(values, undefined, resolverOptions);
}

const login: LoginFormValues = {
  email: "you@company.ru",
  password: "secret",
  remember: true,
};

describe("loginResolver", () => {
  it("переводит тексты ошибок контракта на русский", async () => {
    expect(
      await messages(loginResolver, {
        email: "",
        password: "",
        remember: true,
      }),
    ).toEqual({ email: "Введите email", password: "Введите пароль" });
  });

  it("сообщает про неверный формат email по-русски", async () => {
    expect(
      await messages(loginResolver, { ...login, email: "you@" }),
    ).toMatchObject({ email: "Некорректный email" });
  });

  it("берёт максимум пароля из issue, а не из текста", async () => {
    expect(
      await messages(loginResolver, { ...login, password: "a".repeat(200) }),
    ).toMatchObject({
      password: expect.stringMatching(/^Пароль: максимум \d+ симв\.$/),
    });
  });

  it("пропускает валидное значение дальше без полей формы", async () => {
    const result = await submit(loginResolver, login);

    expect(result.errors).toEqual({});
    expect(result.values).toEqual({
      email: "you@company.ru",
      password: "secret",
    });
  });
});

describe("registerResolver", () => {
  const valid: RegisterFormValues = {
    name: "Иван",
    email: "you@company.ru",
    password: "secret123",
    confirm: "secret123",
    terms: true,
  };

  it("отдаёт русские тексты для ошибок контракта", async () => {
    expect(await messages(registerResolver, { ...valid, name: "" })).toEqual({
      name: "Введите имя",
    });
  });

  it("сохраняет сообщения формы: пароли и условия", async () => {
    expect(
      await messages(registerResolver, {
        ...valid,
        confirm: "other123",
        terms: false,
      }),
    ).toMatchObject({
      confirm: "Пароли не совпадают",
      terms: "Нужно принять условия",
    });
  });

  it("убирает из результата поля, которых нет в контракте", async () => {
    const result = await submit(registerResolver, valid);

    expect(result.errors).toEqual({});
    expect(result.values).toEqual({
      name: "Иван",
      email: "you@company.ru",
      password: "secret123",
    });
  });

  it("показывает русский текст для слишком длинного имени", async () => {
    expect(
      await messages(registerResolver, { ...valid, name: "И".repeat(200) }),
    ).toMatchObject({
      name: expect.stringMatching(/^Имя: максимум \d+ симв\.$/),
    });
  });
});
