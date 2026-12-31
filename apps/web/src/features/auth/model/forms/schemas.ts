import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import type { RegisterRequest } from "@/shared/api";
import {
  ForgotPasswordRequest as ForgotPasswordRequestSchema,
  LoginRequest as LoginRequestSchema,
  RegisterRequest as RegisterRequestSchema,
  ResetPasswordRequest as ResetPasswordRequestSchema,
  VerifyEmailRequest as VerifyEmailRequestSchema,
} from "@/shared/api/generated/model";
import { authErrorMessage } from "../errors/error-messages";
import type { AuthMode } from "./types";

// Проверки полей берём из контракта бэкенда (`generated/model/*.zod.ts`):
// `.pipe(...)` прогоняет уже подготовленное значение через ту же схему, что
// проверяет запрос на сервере, — лимиты и форматы здесь не дублируются.
// Тексты ошибок контракта лежат в `./error-messages` и отдаются готовыми
// резолверами ниже.

// Обязательное текстовое поле: обрезаем пробелы и требуем непустое значение.
const requiredText = (message: string) =>
  z.string().trim().min(1, { error: message });

// Пароль не обрезаем — пробелы в нём значащие.
const requiredPassword = (message: string) =>
  z.string().min(1, { error: message });

// Поле пароля регистрации использует сгенерированный API-контракт регистрации.
const registerPasswordField = requiredPassword("Введите пароль").pipe(
  RegisterRequestSchema.shape.password,
);

export const loginSchema = LoginRequestSchema.extend({
  email: requiredText("Введите email").pipe(LoginRequestSchema.shape.email),
  password: requiredPassword("Введите пароль").pipe(
    LoginRequestSchema.shape.password,
  ),
});

export type LoginFormValues = z.input<typeof loginSchema>;
export type LoginData = z.output<typeof loginSchema>;

// Резолвер отдаём вместе со схемой: тексты для ошибок контракта задаются здесь же,
// иначе форма получит английские сообщения Zod. Подключается в `useForm`.
export const loginResolver = zodResolver(loginSchema, {
  error: authErrorMessage,
});

export const forgotPasswordSchema = ForgotPasswordRequestSchema.extend({
  email: requiredText("Введите email").pipe(
    ForgotPasswordRequestSchema.shape.email,
  ),
});

export type ForgotPasswordFormValues = z.input<typeof forgotPasswordSchema>;
export type ForgotPasswordData = z.output<typeof forgotPasswordSchema>;

export const forgotPasswordResolver = zodResolver(forgotPasswordSchema, {
  error: authErrorMessage,
});

export const newPasswordSchema = ResetPasswordRequestSchema.pick({
  password: true,
}).extend({
  password: requiredPassword("Введите пароль").pipe(
    ResetPasswordRequestSchema.shape.password,
  ),
});

export type NewPasswordFormValues = z.input<typeof newPasswordSchema>;
export type NewPasswordData = z.output<typeof newPasswordSchema>;

export const newPasswordResolver = zodResolver(newPasswordSchema, {
  error: authErrorMessage,
});

const registerFields = RegisterRequestSchema.extend({
  name: requiredText("Введите имя").pipe(RegisterRequestSchema.shape.name),
  email: requiredText("Введите email").pipe(RegisterRequestSchema.shape.email),
  password: registerPasswordField,
  confirm: z.string().min(1, { error: "Повторите пароль" }),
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
  // confirm нужен только форме — на бэкенд уходит тело RegisterRequest.
  // Поля перечислены явно: новое поле формы не уйдёт в запрос по ошибке.
  .transform(({ name, email, password }): RegisterRequest => ({
    name,
    email,
    password,
  }));

export type RegisterFormValues = z.input<typeof registerSchema>;
export type RegisterData = z.output<typeof registerSchema>;

export const registerResolver = zodResolver(registerSchema, {
  error: authErrorMessage,
});

// Reuse the generated API contract for the code field instead of repeating
// its format constraint in the verification flow.
export const emailVerificationSchema = VerifyEmailRequestSchema.extend({
  code: z.string().pipe(VerifyEmailRequestSchema.shape.code),
});

export const emailVerificationCodeSchema = emailVerificationSchema.shape.code;

export const emailVerificationFormSchema = emailVerificationSchema.pick({
  code: true,
});

export type EmailVerificationFormValues = z.input<
  typeof emailVerificationFormSchema
>;
// Проверка кода из контракта; длина ввода для маски в UI — отдельно
// (config/email-verification.ts), валидность кода проверяется только этой схемой.
export const verifyEmailCodeSchema = VerifyEmailRequestSchema.shape.code;

export function createAuthResolver(mode: AuthMode) {
  const schema = mode === "register" ? registerSchema : loginSchema;

  return zodResolver(schema, {
    error: authErrorMessage,
  });
}
