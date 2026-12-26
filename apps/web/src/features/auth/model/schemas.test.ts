import { describe, expect, it } from "vitest";

import {
  forgotPasswordRequestEmailMax,
  loginRequestEmailMax,
  loginRequestPasswordMax,
  registerRequestNameMax,
  registerRequestNameMin,
  registerRequestPasswordMax,
  registerRequestPasswordMin,
} from "@/shared/api/generated/model";
import {
  forgotPasswordSchema,
  loginSchema,
  newPasswordSchema,
  registerSchema,
  verifyEmailCodeSchema,
} from "./schemas";

type Issue = {
  code: string;
  path: PropertyKey[];
  message: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
};

function issuesOf(result: {
  success: boolean;
  error?: { issues: readonly Issue[] };
}) {
  const byField: Record<string, Issue> = {};
  for (const issue of result.error?.issues ?? []) {
    const key = String(issue.path[0]);
    byField[key] ??= issue;
  }
  return byField;
}

function fieldErrors(result: {
  success: boolean;
  error?: { issues: readonly Issue[] };
}) {
  const errors: Record<string, string> = {};
  for (const [field, issue] of Object.entries(issuesOf(result))) {
    errors[field] = issue.message;
  }
  return errors;
}

describe("loginSchema", () => {
  const valid = { email: "you@company.ru", password: "secret" };

  it("принимает корректные данные и обрезает пробелы в email", () => {
    const result = loginSchema.safeParse({
      ...valid,
      email: "  you@company.ru ",
    });
    expect(result.success).toBe(true);
    expect(result.data?.email).toBe("you@company.ru");
  });

  it("требует непустой email", () => {
    expect(
      fieldErrors(loginSchema.safeParse({ ...valid, email: "  " })),
    ).toEqual({ email: "Введите email" });
  });

  it("проверяет формат email правилом из контракта", () => {
    expect(
      issuesOf(loginSchema.safeParse({ ...valid, email: "you@" })).email.code,
    ).toBe("invalid_format");
  });

  it("требует пароль", () => {
    expect(
      fieldErrors(loginSchema.safeParse({ ...valid, password: "" })),
    ).toEqual({ password: "Введите пароль" });
  });

  it("отправляет на бэкенд только поля контракта", () => {
    expect(loginSchema.parse(valid)).toEqual({
      email: "you@company.ru",
      password: "secret",
    });
  });

  it("берёт максимум длины email из контракта", () => {
    const issue = issuesOf(
      loginSchema.safeParse({
        ...valid,
        email: "a".repeat(loginRequestEmailMax + 3) + "@company.ru",
      }),
    ).email;
    expect(issue).toMatchObject({
      code: "too_big",
      maximum: loginRequestEmailMax,
    });
  });

  it("берёт максимум длины пароля из контракта", () => {
    const issue = issuesOf(
      loginSchema.safeParse({
        ...valid,
        password: "a".repeat(loginRequestPasswordMax + 1),
      }),
    ).password;
    expect(issue).toMatchObject({
      code: "too_big",
      maximum: loginRequestPasswordMax,
    });
  });
});

describe("forgotPasswordSchema", () => {
  it("requires email and trims surrounding whitespace", () => {
    expect(
      fieldErrors(forgotPasswordSchema.safeParse({ email: "  " })),
    ).toEqual({ email: "Введите email" });

    expect(forgotPasswordSchema.parse({ email: "  you@company.ru " })).toEqual({
      email: "you@company.ru",
    });
  });

  it("uses the generated API email format and length constraints", () => {
    expect(
      issuesOf(forgotPasswordSchema.safeParse({ email: "you@" })).email.code,
    ).toBe("invalid_format");

    const issue = issuesOf(
      forgotPasswordSchema.safeParse({
        email: `${"a".repeat(forgotPasswordRequestEmailMax)}@company.ru`,
      }),
    ).email;
    expect(issue).toMatchObject({
      code: "too_big",
      maximum: forgotPasswordRequestEmailMax,
    });
  });

  it("returns only the API request field", () => {
    expect(forgotPasswordSchema.parse({ email: "you@company.ru" })).toEqual({
      email: "you@company.ru",
    });
  });
});

describe("newPasswordSchema", () => {
  it("requires a password", () => {
    expect(fieldErrors(newPasswordSchema.safeParse({ password: "" }))).toEqual({
      password: "Введите пароль",
    });
  });

  it("uses the registration password policy for reset passwords", () => {
    const shortPassword = "a".repeat(registerRequestPasswordMin - 1);
    const shortIssue = issuesOf(
      newPasswordSchema.safeParse({ password: shortPassword }),
    ).password;
    expect(shortIssue).toMatchObject({
      code: "too_small",
      minimum: registerRequestPasswordMin,
    });

    expect(
      newPasswordSchema.safeParse({
        password: "a".repeat(registerRequestPasswordMin),
      }).success,
    ).toBe(true);

    const longIssue = issuesOf(
      newPasswordSchema.safeParse({
        password: "a".repeat(registerRequestPasswordMax + 1),
      }),
    ).password;
    expect(longIssue).toMatchObject({
      code: "too_big",
      maximum: registerRequestPasswordMax,
    });
  });

  it("returns only the new password, without requiring the reset token in the UI schema", () => {
    expect(newPasswordSchema.parse({ password: "password123" })).toEqual({
      password: "password123",
    });
  });
});

describe("registerSchema", () => {
  const valid = {
    name: "Иван",
    email: "you@company.ru",
    password: "password1",
    confirm: "password1",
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
    });
    expect(fieldErrors(result)).toEqual({
      name: "Введите имя",
      email: "Введите email",
      password: "Введите пароль",
      confirm: "Повторите пароль",
    });
  });

  it("просит повторить пароль, а не пишет, что пароли не совпадают", () => {
    expect(
      fieldErrors(registerSchema.safeParse({ ...valid, confirm: "" })),
    ).toEqual({ confirm: "Повторите пароль" });
  });

  it("берёт минимум длины имени из контракта", () => {
    const issue = issuesOf(
      registerSchema.safeParse({ ...valid, name: " И " }),
    ).name;
    expect(issue).toMatchObject({
      code: "too_small",
      minimum: registerRequestNameMin,
    });
  });

  it("берёт минимум длины пароля из контракта", () => {
    const issue = issuesOf(
      registerSchema.safeParse({
        ...valid,
        password: "short",
        confirm: "short",
      }),
    ).password;
    expect(issue).toMatchObject({
      code: "too_small",
      minimum: registerRequestPasswordMin,
    });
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

  it("берёт максимум длины имени из контракта", () => {
    expect(
      registerSchema.safeParse({
        ...valid,
        name: "И".repeat(registerRequestNameMax),
      }).success,
    ).toBe(true);
    const issue = issuesOf(
      registerSchema.safeParse({
        ...valid,
        name: "И".repeat(registerRequestNameMax + 1),
      }),
    ).name;
    expect(issue).toMatchObject({
      code: "too_big",
      maximum: registerRequestNameMax,
    });
  });

  it("берёт максимум длины пароля из контракта", () => {
    const long = "a".repeat(registerRequestPasswordMax + 1);
    const issue = issuesOf(
      registerSchema.safeParse({ ...valid, password: long, confirm: long }),
    ).password;
    expect(issue).toMatchObject({
      code: "too_big",
      maximum: registerRequestPasswordMax,
    });
  });
});

describe("verifyEmailCodeSchema", () => {
  it("принимает шестизначный код", () => {
    expect(verifyEmailCodeSchema.safeParse("123456").success).toBe(true);
  });

  it("отклоняет код короче шести цифр", () => {
    expect(verifyEmailCodeSchema.safeParse("12345").success).toBe(false);
  });

  it("отклоняет код длиннее шести цифр", () => {
    expect(verifyEmailCodeSchema.safeParse("1234567").success).toBe(false);
  });

  it("отклоняет нецифровые символы", () => {
    expect(verifyEmailCodeSchema.safeParse("12345a").success).toBe(false);
    expect(verifyEmailCodeSchema.safeParse("abcdef").success).toBe(false);
  });
});
