import { describe, expect, it } from "vitest";

import { inviteMemberResolver, inviteMemberSchema } from "./invite-schema";

// Резолвер react-hook-form вызываем напрямую: так проверяем и тексты ошибок,
// которые форма реально покажет.
async function validate(values: { email: string; role: string }) {
  return inviteMemberResolver(values as never, undefined, {
    fields: {},
    shouldUseNativeValidation: false,
  });
}

// Тексты ошибок по полям, как их увидит форма.
async function messages(values: { email: string; role: string }) {
  const result = await validate(values);
  return {
    email: result.errors.email?.message,
    role: result.errors.role?.message,
  };
}

describe("inviteMemberResolver", () => {
  it("требует почту", async () => {
    const result = await validate({ email: "", role: "member" });

    expect(result.errors.email?.message).toBe("Введите почту");
    expect(result.errors.role).toBeUndefined();
  });

  it("проверяет формат почты", async () => {
    const { email } = await messages({ email: "daria@", role: "member" });

    expect(email).toBe("Некорректная почта");
  });

  it("отклоняет адрес длиннее лимита контракта", async () => {
    const { email } = await messages({
      email: "a".repeat(246) + "@orbital.team",
      role: "member",
    });

    expect(email).toBe("Почта: максимум 254 симв.");
  });

  it("обрезает пробелы вокруг почты", async () => {
    const result = await validate({
      email: "  daria@orbital.team ",
      role: "member",
    });

    expect(result.errors).toEqual({});
    expect(result.values.email).toBe("daria@orbital.team");
  });

  it("не даёт пригласить владельца", async () => {
    const { role } = await messages({
      email: "daria@orbital.team",
      role: "owner",
    });

    expect(role).toBe("Выберите роль");
  });

  it("принимает администратора", async () => {
    const result = await validate({
      email: "daria@orbital.team",
      role: "admin",
    });

    expect(result.errors).toEqual({});
    expect(result.values).toEqual({
      email: "daria@orbital.team",
      role: "admin",
    });
  });
});

describe("inviteMemberSchema", () => {
  it("берёт лимит почты из контракта бэкенда", () => {
    const result = inviteMemberSchema.safeParse({
      email: "a".repeat(246) + "@orbital.team",
      role: "member",
    });

    expect(result.success).toBe(false);
  });
});
