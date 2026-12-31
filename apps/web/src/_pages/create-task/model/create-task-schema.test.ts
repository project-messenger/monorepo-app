import { describe, expect, it } from "vitest";

import { NO_ASSIGNEE_VALUE } from "../config/create-task";
import {
  buildCreateTaskData,
  checklistDraftSchema,
  checklistItemSchema,
  createTaskResolver,
  createTaskSchema,
  type CreateTaskFormValues,
} from "./create-task-schema";
import { createTaskFieldErrorMessage } from "./error-messages";

const baseValues: CreateTaskFormValues = {
  title: "Заголовок",
  description: "",
  statusId: "11111111-1111-4111-8111-111111111111",
  assigneeId: NO_ASSIGNEE_VALUE,
  priority: "medium",
  dueDate: "",
  checklist: [],
};

// Резолвер react-hook-form вызываем напрямую: так проверяем и тексты ошибок,
// которые форма реально покажет.
async function validate(values: CreateTaskFormValues) {
  return createTaskResolver(values, undefined, {
    fields: {},
    shouldUseNativeValidation: false,
  });
}

// Тексты ошибок по полям, как их увидит форма.
async function messages(values: CreateTaskFormValues) {
  const result = await validate(values);
  return {
    title: result.errors.title?.message,
    description: result.errors.description?.message,
    statusId: result.errors.statusId?.message,
    assigneeId: result.errors.assigneeId?.message,
    priority: result.errors.priority?.message,
    dueDate: result.errors.dueDate?.message,
  };
}

describe("createTaskSchema", () => {
  it("принимает минимальные значения и приводит пустые опциональные поля к undefined", () => {
    const parsed = createTaskSchema.safeParse(baseValues);

    expect(parsed.success).toBe(true);
    if (!parsed.success) throw new Error("ожидался успешный разбор");

    expect(parsed.data.title).toBe("Заголовок");
    expect(parsed.data.description).toBeUndefined();
    expect(parsed.data.assigneeId).toBeUndefined();
    expect(parsed.data.dueDate).toBeUndefined();
    expect(parsed.data.priority).toBe("medium");
    expect(parsed.data.checklist).toEqual([]);
  });

  it("обрезает пробелы в полном наборе значений и не добавляет поля источника", () => {
    const parsed = createTaskSchema.safeParse({
      ...baseValues,
      title: "  Задача  ",
      description: "  Текст  ",
      assigneeId: "22222222-2222-4222-8222-222222222222",
      priority: "urgent",
      dueDate: "2026-12-31",
      checklist: [{ text: "  Пункт  ", isDone: true }],
    });

    expect(parsed.success).toBe(true);
    if (!parsed.success) throw new Error("ожидался успешный разбор");

    const body = buildCreateTaskData(parsed.data);

    expect(body.title).toBe("Задача");
    expect(body.description).toBe("Текст");
    expect(body.statusId).toBe(baseValues.statusId);
    expect(body.priority).toBe("urgent");
    expect(body.assigneeId).toBe("22222222-2222-4222-8222-222222222222");
    expect(body.dueDate).toBe("2026-12-31");
    expect(body.checklist).toEqual([{ text: "Пункт", isDone: true }]);
    expect("source" in body).toBe(false);
    expect("author" in body).toBe(false);
    expect("blockedReason" in body).toBe(false);
  });

  it("не включает пустые опциональные поля в тело запроса", () => {
    const parsed = createTaskSchema.safeParse(baseValues);

    expect(parsed.success).toBe(true);
    if (!parsed.success) throw new Error("ожидался успешный разбор");

    const body = buildCreateTaskData(parsed.data);

    expect("description" in body).toBe(false);
    expect("assigneeId" in body).toBe(false);
    expect("dueDate" in body).toBe(false);
    expect("checklist" in body).toBe(false);
    expect("source" in body).toBe(false);
  });

  it("валидирует title русскими сообщениями", async () => {
    for (const title of ["", "   "]) {
      const { title: message } = await messages({ ...baseValues, title });

      expect(message).toContain("Введите название задачи");
      expect(message).not.toContain("Too");
      expect(message).not.toContain("String");
      expect(message).not.toContain("Invalid");
    }

    const { title: tooLong } = await messages({
      ...baseValues,
      title: "а".repeat(201),
    });

    expect(tooLong).toContain("200");
    expect(tooLong).not.toContain("Too big");

    const { title: withNul } = await messages({
      ...baseValues,
      title: "ab\u0000c",
    });

    expect(withNul).toContain("нулевой символ");

    const result = await validate({
      ...baseValues,
      title: "а".repeat(200),
    });

    expect(result.errors).toEqual({});
  });

  it("валидирует description русскими сообщениями", async () => {
    const { description: tooLong } = await messages({
      ...baseValues,
      description: "б".repeat(10001),
    });

    expect(tooLong).toContain("10000");
    expect(tooLong).not.toContain("Too");
    expect(tooLong).not.toContain("String");
    expect(tooLong).not.toContain("Invalid");

    const result = await validate({
      ...baseValues,
      description: "б".repeat(10000),
    });

    expect(result.errors).toEqual({});

    const { description: withNul } = await messages({
      ...baseValues,
      description: "a\u0000b",
    });

    expect(withNul).toContain("нулевой символ");
  });

  it("валидирует dueDate русскими сообщениями", async () => {
    const { dueDate: yearTooSmall } = await messages({
      ...baseValues,
      dueDate: "0000-05-01",
    });

    expect(yearTooSmall).toContain("не меньше 0001");
    expect(yearTooSmall).not.toContain("Invalid");

    const { dueDate: badFormat } = await messages({
      ...baseValues,
      dueDate: "17.11.2026",
    });

    expect(badFormat).toContain("ГГГГ-ММ-ДД");
    expect(badFormat).not.toContain("Invalid");
    expect(badFormat).not.toContain("Too");

    const result = await validate({
      ...baseValues,
      dueDate: "0001-01-01",
    });

    expect(result.errors).toEqual({});
  });

  it("валидирует assigneeId, statusId и priority русскими сообщениями", async () => {
    const { assigneeId } = await messages({
      ...baseValues,
      assigneeId: "not-a-uuid",
    });

    expect(assigneeId).toContain("исполнител");
    expect(assigneeId).not.toContain("Invalid");

    const { statusId } = await messages({
      ...baseValues,
      statusId: "bad",
    });

    expect(statusId).toContain("статус");
    expect(statusId).not.toContain("Invalid");

    const { priority } = await messages({
      ...baseValues,
      priority: "extreme" as CreateTaskFormValues["priority"],
    });

    expect(priority).toContain("приоритет");
    expect(priority).not.toContain("Invalid");
  });

  it("валидирует пункты чеклиста и обрезает их текст", () => {
    const empty = checklistDraftSchema.safeParse("");

    expect(empty.success).toBe(false);
    if (!empty.success) {
      expect(empty.error.issues[0]?.message).toBe(
        "Введите текст пункта чеклиста",
      );
    }

    const tooLong = checklistDraftSchema.safeParse("в".repeat(201));

    if (tooLong.success) {
      throw new Error("Ожидалась ошибка длины пункта чеклиста");
    }

    const draftIssue = tooLong.error.issues[0];
    if (draftIssue.code !== "too_big") {
      throw new Error("Ожидался код too_big для пункта чеклиста");
    }
    const mappedMessage = createTaskFieldErrorMessage({
      ...draftIssue,
      code: "too_big" as const,
      input: draftIssue.input,
      path: ["checklist", 0, "text"],
    });
    expect(mappedMessage).toBe("Пункт чеклиста: не более 200 симв.");
    expect(mappedMessage).not.toMatch(/[A-Za-z]/);

    const withNul = checklistDraftSchema.safeParse("a\u0000");

    expect(withNul.success).toBe(false);
    if (!withNul.success) {
      expect(
        withNul.error.issues.some((issue) =>
          issue.message.includes("нулевой символ"),
        ),
      ).toBe(true);
    }

    expect(
      checklistItemSchema.parse({ text: "  Пункт  ", isDone: false }),
    ).toEqual({ text: "Пункт", isDone: false });
  });
});
