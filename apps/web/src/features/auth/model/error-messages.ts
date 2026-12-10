import type { z } from "zod";

// Сообщения для ошибок, которые пришли из проверок контракта бэкенда
// (`generated/model/*.zod.ts`): у них нет своих текстов, а числа берём из issue.
// Подключается внутри резолверов форм — `loginResolver` / `registerResolver`
// в `./schemas`, поэтому форма не может получить английский текст Zod.

type ValidationIssue = Parameters<
  NonNullable<z.core.ParseContext<z.core.$ZodIssue>["error"]>
>[0];

// Заголовок поля в сообщении. Поля confirm здесь нет,
// поскольку оно отсутствует в контракте и имеет свои тексты ошибок в схеме.
const fieldTitles: Readonly<Record<string, string>> = {
  name: "Имя",
  email: "Email",
  password: "Пароль",
};

function formatLimit(issue: ValidationIssue, label: string): string {
  const suffix = issue.code === "too_small" ? "минимум" : "максимум";
  const limit = issue.code === "too_small" ? issue.minimum : issue.maximum;
  return `${label}: ${suffix} ${limit} симв.`;
}

export function authErrorMessage(issue: ValidationIssue): string | undefined {
  const field = String(issue.path?.[0] ?? "");
  const label = fieldTitles[field];
  if (!label) return undefined;

  switch (issue.code) {
    case "too_small":
    case "too_big":
      return formatLimit(issue, label);
    case "invalid_format":
      return field === "email"
        ? "Некорректный email"
        : `${label}: неверный формат`;
    default:
      return undefined;
  }
}
