import { describe, expect, it } from "vitest";

import { ApiError } from "@/shared/api";
import {
  createTaskRequestChecklistItemTextMax,
  createTaskRequestDescriptionMax,
  createTaskRequestTitleMax,
} from "@/shared/api/generated/model";

import {
  createTaskFieldErrorMessage,
  parseTaskServerFieldErrors,
  projectLoadErrorMessage,
  statusesLoadErrorMessage,
  taskCreateFormErrorMessage,
  taskCreatedToastMessage,
} from "./error-messages";

const serverEnglishMarker = "SERVER_ENGLISH_SHOULD_NOT_LEAK";

function validationErrorBody(
  errors: Array<{ code: string; message: string; path: string }>,
) {
  return {
    statusCode: 400 as const,
    message: "Bad request",
    error: "Bad Request",
    errorCode: "validation_failed" as const,
    errors,
  };
}

describe("createTaskFieldErrorMessage", () => {
  it("для too_big показывает лимит поля, а для invalid_format — подсказку по полю", () => {
    expect(
      createTaskFieldErrorMessage({
        code: "too_big",
        origin: "string",
        maximum: createTaskRequestTitleMax,
        path: ["title"],
        input: "x",
      }),
    ).toContain(String(createTaskRequestTitleMax));

    expect(
      createTaskFieldErrorMessage({
        code: "too_big",
        origin: "string",
        maximum: createTaskRequestDescriptionMax,
        path: ["description"],
        input: "x",
      }),
    ).toContain(String(createTaskRequestDescriptionMax));

    expect(
      createTaskFieldErrorMessage({
        code: "too_big",
        origin: "string",
        maximum: createTaskRequestChecklistItemTextMax,
        path: ["checklist", 0, "text"],
        input: "x",
      }),
    ).toContain("Пункт чеклиста");

    expect(
      createTaskFieldErrorMessage({
        code: "invalid_format",
        format: "date",
        path: ["dueDate"],
        input: "bad",
      }),
    ).toBe("Дата должна быть в формате ГГГГ-ММ-ДД");

    expect(
      createTaskFieldErrorMessage({
        code: "invalid_format",
        format: "uuid",
        path: ["statusId"],
        input: "bad",
      }),
    ).toBe("Выберите статус из списка");

    expect(
      createTaskFieldErrorMessage({
        code: "invalid_format",
        format: "uuid",
        path: ["assigneeId"],
        input: "bad",
      }),
    ).toBe("Выберите исполнителя из участников проекта");

    expect(
      createTaskFieldErrorMessage({
        code: "invalid_format",
        format: "regex",
        path: ["priority"],
        input: "bad",
      }),
    ).toBe("Выберите приоритет");
  });
});

describe("taskCreateFormErrorMessage", () => {
  it("для статусов и сетевой ошибки возвращает русские тексты без текста из тела ApiError", () => {
    const badRequest = new ApiError(400, { message: serverEnglishMarker });

    expect(taskCreateFormErrorMessage(badRequest)).toBe(
      "Не удалось создать задачу. Проверьте поля формы и выбранные значения.",
    );
    expect(taskCreateFormErrorMessage(badRequest)).not.toContain(
      serverEnglishMarker,
    );

    expect(taskCreateFormErrorMessage(new ApiError(403, {}))).toBe(
      "У вас нет прав на создание задачи в этом проекте.",
    );

    expect(taskCreateFormErrorMessage(new ApiError(404, {}))).toBe(
      "Проект, статус или исполнитель недоступны. Обновите данные и попробуйте снова.",
    );

    expect(taskCreateFormErrorMessage(new ApiError(503, {}))).toBe(
      "Сервер не смог создать задачу. Попробуйте ещё раз позже.",
    );
    expect(taskCreateFormErrorMessage(new ApiError(503, {}))).not.toContain(
      "API 503",
    );

    expect(taskCreateFormErrorMessage(new Error("network"))).toBe(
      "Не удалось отправить запрос. Проверьте подключение к сети и попробуйте снова.",
    );
  });
});

describe("parseTaskServerFieldErrors", () => {
  it("переводит серверные ошибки полей в русские тексты и не пропускает английский текст сервера", () => {
    const result = parseTaskServerFieldErrors(
      new ApiError(
        400,
        validationErrorBody([
          {
            path: "title",
            code: "too_big",
            message: serverEnglishMarker,
          },
          {
            path: "description",
            code: "too_big",
            message: serverEnglishMarker,
          },
          {
            path: "checklist.0.text",
            code: "too_big",
            message: serverEnglishMarker,
          },
          {
            path: "source.messageId",
            code: "custom",
            message: serverEnglishMarker,
          },
        ]),
      ),
    );

    if (!result) throw new Error("ожидался результат разбора ошибок");

    expect(result.fields).toHaveLength(2);
    expect(result.fields[0]).toEqual({
      field: "title",
      message: `Название: не более ${createTaskRequestTitleMax} симв.`,
    });
    expect(result.fields[1]).toEqual({
      field: "description",
      message: `Описание: не более ${createTaskRequestDescriptionMax} симв.`,
    });
    expect(result.checklistMessage).toContain(
      String(createTaskRequestChecklistItemTextMax),
    );
    expect(JSON.stringify(result)).not.toContain(serverEnglishMarker);
  });

  it("для слишком короткого пункта чеклиста возвращает диапазон без полей формы", () => {
    const result = parseTaskServerFieldErrors(
      new ApiError(
        400,
        validationErrorBody([
          {
            path: "checklist.1.text",
            code: "too_small",
            message: serverEnglishMarker,
          },
        ]),
      ),
    );

    if (!result) throw new Error("ожидался результат разбора ошибок");

    expect(result.fields).toEqual([]);
    expect(result.checklistMessage).toContain(
      `1–${createTaskRequestChecklistItemTextMax}`,
    );
  });

  it("возвращает null для не-ApiError, строкового тела и невалидного тела", () => {
    expect(parseTaskServerFieldErrors(new Error("x"))).toBeNull();
    expect(
      parseTaskServerFieldErrors(new ApiError(500, "bad gateway")),
    ).toBeNull();
    expect(
      parseTaskServerFieldErrors(new ApiError(400, { foo: 1 })),
    ).toBeNull();
  });
});

describe("projectLoadErrorMessage и statusesLoadErrorMessage", () => {
  it("для 404 и 403 у проекта и 404 у статусов сообщает о проекте, для остальных — об ошибке загрузки", () => {
    expect(projectLoadErrorMessage(new ApiError(404, {}))).toBe(
      "Проект не найден или вы не состоите в нём.",
    );
    expect(projectLoadErrorMessage(new ApiError(403, {}))).toBe(
      "Проект не найден или вы не состоите в нём.",
    );
    expect(projectLoadErrorMessage(new ApiError(500, {}))).toBe(
      "Не удалось загрузить проект. Попробуйте ещё раз.",
    );

    expect(statusesLoadErrorMessage(new ApiError(404, {}))).toBe(
      "Проект не найден или вы не состоите в нём.",
    );
    expect(statusesLoadErrorMessage(new ApiError(403, {}))).toBe(
      "Не удалось загрузить статусы проекта. Попробуйте ещё раз.",
    );
    expect(statusesLoadErrorMessage(new ApiError(500, {}))).toBe(
      "Не удалось загрузить статусы проекта. Попробуйте ещё раз.",
    );
  });
});

describe("taskCreatedToastMessage", () => {
  it("сообщает ключ созданной задачи", () => {
    expect(taskCreatedToastMessage("WEB-128")).toBe("Задача WEB-128 создана");
  });
});
