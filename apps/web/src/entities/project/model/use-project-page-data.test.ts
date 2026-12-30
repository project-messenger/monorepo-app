import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api";
import { projectLoadErrorMessage } from "./use-project-page-data";

describe("projectLoadErrorMessage", () => {
  it.each([403, 404])("объясняет недоступность проекта при %i", (status) => {
    expect(projectLoadErrorMessage(new ApiError(status, {}))).toBe(
      "Проект не найден или вы не состоите в нём.",
    );
  });
  it("предлагает повторить загрузку при ошибке сервера", () => {
    expect(projectLoadErrorMessage(new ApiError(500, {}))).toBe(
      "Не удалось загрузить проект. Попробуйте ещё раз.",
    );
  });
});
