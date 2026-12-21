import { z } from "zod";

import { ApiError } from "@/shared/api";
import { describe, expect, it } from "vitest";

import {
  createProjectErrorMessage,
  createProjectFieldErrorMessage,
} from "./error-messages";

describe("createProjectErrorMessage", () => {
  it("для ошибки не из ApiError предлагает проверить сеть", () => {
    expect(createProjectErrorMessage(new Error("x"))).toBe(
      "Нет сети, попробуйте позже",
    );
  });

  it("для статусов 401, 403, 404 и 409 возвращает точные тексты", () => {
    expect(createProjectErrorMessage(new ApiError(401, {}))).toBe(
      "Сессия истекла, войдите заново",
    );
    expect(createProjectErrorMessage(new ApiError(403, {}))).toBe(
      "Недостаточно прав для создания проекта",
    );
    expect(createProjectErrorMessage(new ApiError(404, {}))).toBe(
      "Пространство или участник не найдены, обновите список участников",
    );
    expect(createProjectErrorMessage(new ApiError(409, {}))).toBe(
      "Проект не создан, обновите страницу",
    );
  });

  it("для 501 сообщает, что создание пока недоступно", () => {
    expect(createProjectErrorMessage(new ApiError(501, {}))).toBe(
      "Создание проектов пока недоступно, попробуйте позже",
    );
  });

  it("для 400 без errorCode предлагает проверить данные формы", () => {
    expect(createProjectErrorMessage(new ApiError(400, {}))).toBe(
      "Проверьте данные формы",
    );
  });

  it("для 500 предлагает попробовать позже", () => {
    expect(createProjectErrorMessage(new ApiError(500, {}))).toBe(
      "Ошибка сервера, попробуйте позже",
    );
  });

  it("дляerrorCode already_project_member сообщает, что участник уже в проекте", () => {
    const error = new ApiError(400, { errorCode: "already_project_member" });

    expect(createProjectErrorMessage(error)).toBe(
      "Один из выбранных участников уже в проекте",
    );
  });

  it("для errorCode project_key_taken сообщает, что ключ уже занят", () => {
    const error = new ApiError(409, { errorCode: "project_key_taken" });

    expect(createProjectErrorMessage(error)).toBe(
      "Проект с таким ключом уже есть",
    );
  });

  it("для errorCode validation_failed предлагает проверить данные формы", () => {
    const error = new ApiError(500, { errorCode: "validation_failed" });

    expect(createProjectErrorMessage(error)).toBe("Проверьте данные формы");
  });
});

describe("createProjectFieldErrorMessage", () => {
  type FieldIssue = Parameters<typeof createProjectFieldErrorMessage>[0];

  function issueFrom(schema: z.ZodType, value: unknown): FieldIssue {
    const result = schema.safeParse(value);
    if (result.success) throw new Error("ожидался провал валидации");

    const issue = result.error.issues[0];
    if (!issue) throw new Error("ожидался хотя бы один issue");

    return issue as FieldIssue;
  }

  it("для слишком длинного названия возвращает текст с максимумом", () => {
    const issue = issueFrom(z.object({ name: z.string().max(50) }), {
      name: "x".repeat(51),
    });

    expect(issue.code).toBe("too_big");
    expect(createProjectFieldErrorMessage(issue)).toBe(
      "Название: максимум 50 симв.",
    );
  });

  it("для слишком короткого описания возвращает текст с минимумом, для неизвестного пути — undefined", () => {
    const descriptionIssue = issueFrom(
      z.object({ description: z.string().min(5) }),
      { description: "ab" },
    );

    expect(descriptionIssue.code).toBe("too_small");
    expect(createProjectFieldErrorMessage(descriptionIssue)).toBe(
      "Описание: минимум 5 симв.",
    );

    const unknownIssue = issueFrom(z.object({ other: z.string().max(3) }), {
      other: "abcd",
    });

    expect(createProjectFieldErrorMessage(unknownIssue)).toBeUndefined();
  });

  it("для неверного формата ключа возвращает подсказку формата", () => {
    const issue = issueFrom(
      z.object({ key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/) }),
      { key: "1site" },
    );

    expect(issue.code).toBe("invalid_format");
    expect(createProjectFieldErrorMessage(issue)).toBe(
      "Ключ проекта: 2–10 символов A–Z и 0–9, начиная с буквы",
    );
  });
});
