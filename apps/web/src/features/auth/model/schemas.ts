import { z } from "zod";
import type { LoginRequest, RegisterRequest } from "@/shared/api";
import {
  loginRequestEmailMax,
  loginRequestEmailRegExp,
  loginRequestPasswordMax,
  registerRequestEmailMax,
  registerRequestEmailRegExp,
  registerRequestNameMax,
  registerRequestNameMin,
  registerRequestPasswordMax,
  registerRequestPasswordMin,
} from "@/shared/api/generated/model";

// Ограничения полей — из контракта бэкенда (сгенерированные zod-модели,
// `generated/model/*.zod.ts`); сообщения свои, на русском.
// Поменялся бэкенд — перегенерируйте клиент (`pnpm --filter web generate-api`),
// числа здесь не правятся.

// Пустое поле и неверный формат — разные сообщения: pipe запускает проверку
// формата только если строка непустая (после trim).
const emailField = (max: number, pattern: RegExp) =>
  z
    .string()
    .trim()
    .min(1, { error: "Введите email" })
    .pipe(
      z
        .string()
        .max(max, { error: "Слишком длинный email" })
        .regex(pattern, { error: "Некорректный email" }),
    );

const requiredPassword = z.string().min(1, { error: "Введите пароль" });

export const loginSchema = z
  .object({
    email: emailField(loginRequestEmailMax, loginRequestEmailRegExp),
    password: requiredPassword.max(loginRequestPasswordMax, {
      error: `Пароль — максимум ${loginRequestPasswordMax} символов`,
    }),
    remember: z.boolean(),
  })
  .transform(({ email, password }): LoginRequest => ({ email, password }));

export type LoginFormValues = z.input<typeof loginSchema>;
export type LoginData = z.output<typeof loginSchema>;

const registerFields = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "Введите имя" })
    .min(registerRequestNameMin, {
      error: `Имя — минимум ${registerRequestNameMin} символа`,
    })
    .max(registerRequestNameMax, {
      error: `Имя — максимум ${registerRequestNameMax} символов`,
    }),
  email: emailField(registerRequestEmailMax, registerRequestEmailRegExp),
  password: requiredPassword
    .min(registerRequestPasswordMin, {
      error: `Минимум ${registerRequestPasswordMin} символов`,
    })
    .max(registerRequestPasswordMax, {
      error: `Пароль — максимум ${registerRequestPasswordMax} символов`,
    }),
  confirm: z.string().min(1, { error: "Повторите пароль" }),
  terms: z.boolean().refine(Boolean, { error: "Нужно принять условия" }),
});

const passwordPair = registerFields.pick({ password: true, confirm: true });

export const registerSchema = registerFields
  .refine((data) => data.password === data.confirm, {
    error: "Пароли не совпадают",
    path: ["confirm"],
    // По умолчанию Zod не запускает refine объекта, если ошибка есть в любом поле.
    // Сверяем пароли, как только оба поля сами по себе валидны.
    when: (payload) => passwordPair.safeParse(payload.value).success,
  })
  // confirm и terms нужны только форме — на бэкенд уходит тело RegisterRequest.
  .transform(({ confirm, terms, ...payload }): RegisterRequest => {
    void confirm;
    void terms;
    return payload;
  });

export type RegisterFormValues = z.input<typeof registerSchema>;
export type RegisterData = z.output<typeof registerSchema>;
