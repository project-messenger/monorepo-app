import { describe, expect, it } from "vitest";

import {
  inviteRegisterResolver,
  inviteRegisterSchema,
  type InviteRegisterFormValues,
} from "./invite-schema";

// Лимиты контракта (`RegisterByInvitationRequest`): name — 2…100, password — 8…128.
const validValues: InviteRegisterFormValues = {
  name: "Daria",
  password: "password1",
  confirm: "password1",
};

// Резолвер react-hook-form вызываем напрямую: так проверяем и тексты ошибок,
// которые форма реально покажет.
async function validate(values: InviteRegisterFormValues) {
  return inviteRegisterResolver(values, undefined, {
    fields: {},
    shouldUseNativeValidation: false,
  });
}

// Тексты ошибок по полям, как их увидит форма.
async function messages(values: InviteRegisterFormValues) {
  const result = await validate(values);
  return {
    name: result.errors.name?.message,
    password: result.errors.password?.message,
    confirm: result.errors.confirm?.message,
  };
}

describe("inviteRegisterSchema", () => {
  it("принимает валидные данные и убирает confirm из вывода", () => {
    const result = inviteRegisterSchema.safeParse(validValues);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(Object.keys(result.data)).toEqual(["name", "password"]);
      expect(result.data).toEqual({
        name: "Daria",
        password: "password1",
      });
    }
  });

  it("отмечает несовпадение паролей на confirm", () => {
    const result = inviteRegisterSchema.safeParse({
      ...validValues,
      confirm: "password2",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find(
        (item) => item.path[0] === "confirm",
      );
      expect(issue?.path).toEqual(["confirm"]);
      expect(issue?.message).toBe("Пароли не совпадают");
    }
  });

  it("не сверяет пароли, пока поле с паролем невалидно", () => {
    const result = inviteRegisterSchema.safeParse({
      ...validValues,
      password: "",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const issueMessages = result.error.issues.map((issue) => issue.message);
      expect(issueMessages).toContain("Введите пароль");
      expect(issueMessages).not.toContain("Пароли не совпадают");
    }
  });
});

describe("inviteRegisterResolver", () => {
  it("требует имя", async () => {
    const { name } = await messages({ ...validValues, name: "" });

    expect(name).toBe("Введите имя");
  });

  it("требует повтор пароля", async () => {
    const { confirm } = await messages({ ...validValues, confirm: "" });

    expect(confirm).toBe("Повторите пароль");
  });

  it("проверяет длину имени из контракта", async () => {
    const { name } = await messages({ ...validValues, name: "D" });

    expect(name).toBe("Имя: минимум 2 симв.");
  });

  it("проверяет длину пароля из контракта", async () => {
    const { password } = await messages({
      ...validValues,
      password: "short1",
      confirm: "short1",
    });

    expect(password).toBe("Пароль: минимум 8 симв.");
  });

  it("отклоняет имя длиннее лимита контракта", async () => {
    const { name } = await messages({
      ...validValues,
      name: "a".repeat(101),
    });

    expect(name).toBe("Имя: максимум 100 симв.");
  });
});
