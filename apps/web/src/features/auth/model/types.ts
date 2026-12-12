import type {
  LoginData,
  LoginFormValues,
  RegisterData,
  RegisterFormValues,
} from "./schemas";

export type AuthMode = "login" | "register";

// Серверные ошибки полей (400 validation_failed, email_taken) — поверх
// клиентской zod-валидации, рендерятся рядом с её текстами.
export type AuthFormFieldErrors = Partial<
  Record<"name" | "email" | "password", string>
>;

// Поле формы, чья правка сбрасывает серверные ошибки.
export type AuthFormFieldName = keyof AuthFormFieldErrors | "confirm";

// Значения формы для восстановления при возврате с шага подтверждения email:
// флоу хранит только email и пароль, имя пользователь вводит заново.
export type AuthFormInitialValues = Partial<
  Pick<RegisterData, "email" | "password">
>;

export type AuthFormProps = {
  // Ошибки полей от бэкенда — показываются рядом с zod-ошибками формы.
  fieldErrors?: AuthFormFieldErrors;
  // Общий текст ошибки под кнопкой отправки (не привязан к полю).
  statusError?: string;
  // Блокировка кнопки отправки, пока идёт мутация входа/регистрации.
  isPending?: boolean;
  // Восстановление значений при возврате с экрана ввода кода подтверждения.
  initialValues?: AuthFormInitialValues;
} & (
  | {
      mode: "login";
      onSubmit: (data: LoginData) => void;
    }
  | {
      mode: "register";
      onSubmit: (data: RegisterData) => void;
    }
);

export type AuthFormValues = LoginFormValues | RegisterFormValues;

export type AuthFormData = LoginData | RegisterData;
