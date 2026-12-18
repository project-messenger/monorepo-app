import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import type { RegisterByInvitationRequest } from "@/shared/api";
import { RegisterByInvitationRequest as InviteRegisterRequestSchema } from "@/shared/api/generated/model";

// Проверки полей берём из контракта бэкенда (`generated/model/*.zod.ts`):
// `.pipe(...)` прогоняет уже подготовленное значение через ту же схему, что
// проверяет запрос на сервере, — лимиты и форматы здесь не дублируются.

// Обязательное текстовое поле: обрезаем пробелы и требуем непустое значение.
const requiredText = (message: string) =>
  z.string().trim().min(1, { error: message });

// Пароль не обрезаем — пробелы в нём значащие.
const requiredPassword = (message: string) =>
  z.string().min(1, { error: message });

const inviteRegisterFields = InviteRegisterRequestSchema.extend({
  name: requiredText("Введите имя").pipe(
    InviteRegisterRequestSchema.shape.name,
  ),
  password: requiredPassword("Введите пароль").pipe(
    InviteRegisterRequestSchema.shape.password,
  ),
  confirm: z.string().min(1, { error: "Повторите пароль" }),
});

const passwordPair = inviteRegisterFields.pick({
  password: true,
  confirm: true,
});

export const inviteRegisterSchema = inviteRegisterFields
  .refine((data) => data.password === data.confirm, {
    error: "Пароли не совпадают",
    path: ["confirm"],
    // По умолчанию Zod не запускает refine объекта, если ошибка есть в любом поле.
    // Сверяем пароли, как только оба поля сами по себе валидны.
    when: (payload) => passwordPair.safeParse(payload.value).success,
  })
  // confirm нужен только форме — на бэкенд уходит тело RegisterByInvitationRequest.
  // Поля перечислены явно: новое поле формы не уйдёт в запрос по ошибке.
  .transform(({ name, password }): RegisterByInvitationRequest => ({
    name,
    password,
  }));

export type InviteRegisterFormValues = z.input<typeof inviteRegisterSchema>;

type ValidationIssue = Parameters<
  NonNullable<z.core.ParseContext<z.core.$ZodIssue>["error"]>
>[0];

// Заголовок поля в сообщении. Поля confirm здесь нет,
// поскольку оно отсутствует в контракте и имеет свои тексты ошибок в схеме.
const fieldTitles: Readonly<Record<string, string>> = {
  name: "Имя",
  password: "Пароль",
};

function formatLimit(issue: ValidationIssue, label: string): string {
  const suffix = issue.code === "too_small" ? "минимум" : "максимум";
  const limit = issue.code === "too_small" ? issue.minimum : issue.maximum;
  return `${label}: ${suffix} ${limit} симв.`;
}

// Тексты для проверок контракта `RegisterByInvitationRequest` (лимиты длины
// name и password): подключается через `inviteRegisterResolver`, поэтому
// форма не увидит английский текст Zod. Остальные коды ошибок не
// переопределяем — для них резолвер оставит сообщение по умолчанию.
function inviteErrorMessage(issue: ValidationIssue): string | undefined {
  const field = String(issue.path?.[0] ?? "");
  const label = fieldTitles[field];
  if (!label) return undefined;

  switch (issue.code) {
    case "too_small":
    case "too_big":
      return formatLimit(issue, label);
    default:
      return undefined;
  }
}

// Резолвер отдаём вместе со схемой: тексты для ошибок контракта задаются здесь же,
// иначе форма получит английские сообщения Zod. Подключается в `useForm`.
export const inviteRegisterResolver = zodResolver(inviteRegisterSchema, {
  error: inviteErrorMessage,
});
