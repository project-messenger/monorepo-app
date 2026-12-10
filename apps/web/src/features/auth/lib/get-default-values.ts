import type { LoginFormValues, RegisterFormValues } from "../model/schemas";
import type { AuthFormInitialValues, AuthMode } from "../model/types";

// Значения применяются при монтировании формы: AuthFlow перемонтирует форму,
// вернувшись с шага подтверждения email, — поля уже заполнены.
export function getDefaultValues(
  mode: AuthMode,
  initialValues?: AuthFormInitialValues,
): LoginFormValues | RegisterFormValues {
  if (mode === "register") {
    return {
      name: initialValues?.name ?? "",
      email: initialValues?.email ?? "",
      password: initialValues?.password ?? "",
      // Повтор пароля не восстанавливаем — его пользователь вводит заново.
      confirm: "",
    };
  }

  return {
    email: initialValues?.email ?? "",
    password: initialValues?.password ?? "",
  };
}
