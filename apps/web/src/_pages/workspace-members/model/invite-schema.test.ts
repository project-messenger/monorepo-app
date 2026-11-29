import { describe, expect, it } from "vitest";

import { inviteMemberSchema } from "./invite-schema";

describe("inviteMemberSchema", () => {
  it("требует почту", () => {
    const result = inviteMemberSchema.safeParse({ email: "", role: "member" });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Введите почту");
  });

  it("проверяет формат почты", () => {
    const result = inviteMemberSchema.safeParse({
      email: "daria@",
      role: "member",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Некорректный email");
  });

  it("обрезает пробелы вокруг почты", () => {
    const result = inviteMemberSchema.parse({
      email: "  daria@orbital.team ",
      role: "member",
    });

    expect(result.email).toBe("daria@orbital.team");
  });

  it("не даёт пригласить владельца", () => {
    const result = inviteMemberSchema.safeParse({
      email: "daria@orbital.team",
      role: "owner",
    });

    expect(result.success).toBe(false);
  });

  it("принимает известные роли", () => {
    expect(
      inviteMemberSchema.parse({ email: "a@b.ru", role: "admin" }).role,
    ).toBe("admin");
  });
});
