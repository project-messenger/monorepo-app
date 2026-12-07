import type { z } from "zod";

// TODO: Заменить локальный маппинг после согласования общего решения для ошибок валидации.
type ValidationIssue = Parameters<
  NonNullable<z.core.ParseContext<z.core.$ZodIssue>["error"]>
>[0];

export function workspaceErrorMessage(
  issue: ValidationIssue,
): string | undefined {
  if (String(issue.path?.[0] ?? "") !== "name") return undefined;

  switch (issue.code) {
    case "too_small":
      return "Введите название пространства.";
    case "too_big":
      return `Название пространства должно быть не длиннее ${issue.maximum} символов.`;
    default:
      return undefined;
  }
}
