import { describe, expect, it } from "vitest";
import {
  createProjectRequestDescriptionMax,
  createProjectRequestMembersMax,
  createProjectRequestNameMax,
} from "@/shared/api/generated/model";

import { createProjectResolver } from "./create-project-schema";

type Values = {
  name: string;
  description?: string;
  members?: { userId: string; role: string }[];
};

// Резолвер react-hook-form вызываем напрямую: так проверяем и тексты ошибок,
// которые форма реально покажет.
async function validate(values: Values) {
  return createProjectResolver(values as never, undefined, {
    fields: {},
    shouldUseNativeValidation: false,
  });
}

// Тексты ошибок по полям, как их увидит форма.
async function messages(values: Values) {
  const result = await validate(values);
  return {
    name: result.errors.name?.message,
    description: result.errors.description?.message,
  };
}

const validMember = {
  userId: "00000000-0000-4000-8000-000000000000",
  role: "developer",
};

describe("createProjectResolver", () => {
  it("требует название", async () => {
    const { name } = await messages({ name: "" });

    expect(name).toBe("Введите название проекта");
  });

  it("отклоняет название из одних пробелов", async () => {
    const { name } = await messages({ name: "   " });

    expect(name).toBe("Введите название проекта");
  });

  it("отклоняет название длиннее лимита контракта", async () => {
    const { name } = await messages({
      name: "a".repeat(createProjectRequestNameMax + 1),
    });

    expect(name).toBe(
      `Название: максимум ${createProjectRequestNameMax} симв.`,
    );
  });

  it("отклоняет описание длиннее лимита контракта", async () => {
    const { description } = await messages({
      name: "Планирование",
      description: "a".repeat(createProjectRequestDescriptionMax + 1),
    });

    expect(description).toBe(
      `Описание: максимум ${createProjectRequestDescriptionMax} симв.`,
    );
  });

  it("принимает валидные значения", async () => {
    const result = await validate({
      name: "Планирование",
      description: "",
      members: [],
    });

    expect(result.errors).toEqual({});
  });

  it("отклоняет больше участников, чем разрешает контракт", async () => {
    const result = await validate({
      name: "Планирование",
      members: Array.from(
        { length: createProjectRequestMembersMax + 1 },
        () => ({ ...validMember }),
      ),
    });

    expect(result.errors.members).toBeDefined();
  });

  it("отклоняет участника с ролью вне списка контракта", async () => {
    const result = await validate({
      name: "Планирование",
      members: [{ ...validMember, role: "owner" }],
    });
    // Zod 4 через zodResolver кладёт ошибки элементов массива прямо в `members`.
    const memberErrors = result.errors.members as
      { role?: { message?: string } }[] | undefined;

    expect(memberErrors?.[0]?.role?.message).toBeDefined();
  });

  it("не требует участников", async () => {
    const result = await validate({ name: "Планирование" });

    expect(result.errors.members).toBeUndefined();
  });
});
