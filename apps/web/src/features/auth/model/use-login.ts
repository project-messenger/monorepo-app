"use client";

import { useRef, useState } from "react";

import { useAuthControllerLogin, type User } from "@/shared/api";

import {
  authErrorCodeOf,
  authServerFieldErrors,
  authStatusErrorMessage,
} from "./auth-api-errors";
import type { LoginData } from "./schemas";

type UseLoginParams = {
  onAuthenticated: (user: User) => void;
  onEmailNotVerified: (email: string, password: string) => void;
};

type FieldErrors = NonNullable<ReturnType<typeof authServerFieldErrors>>;

/**
 * Вход: POST /api/auth/login. Навигацией занимается AuthFlow — при успехе
 * хук только зовёт `onAuthenticated` с пользователем из ответа. 403
 * `email_not_verified` — не ошибка формы, а переход на подтверждение
 * email (`onEmailNotVerified`): бэкенд в этом случае присылает новый код.
 * Ошибки разбираются так же, как в остальных auth-формах: поля — через
 * `authServerFieldErrors`, общий текст — через `authStatusErrorMessage`.
 */
export function useLogin(params: UseLoginParams) {
  const login = useAuthControllerLogin();
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>();
  // Двойной сабмит: Enter в поле даёт implicit submit, disabled кнопки не спасает.
  const submitInFlight = useRef(false);

  async function submit(data: LoginData) {
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    setError(undefined);
    setFieldErrors(undefined);

    let user: User;

    try {
      user = await login.mutateAsync({ data });
    } catch (caught) {
      if (authErrorCodeOf(caught) === "email_not_verified") {
        params.onEmailNotVerified(data.email, data.password);
        return;
      }

      const serverFieldErrors = authServerFieldErrors(caught);
      if (serverFieldErrors) {
        setFieldErrors(serverFieldErrors);
        return;
      }

      const statusMessage = authStatusErrorMessage(caught);
      if (statusMessage) setError(statusMessage);
      return;
    } finally {
      submitInFlight.current = false;
    }

    params.onAuthenticated(user);
  }

  function clearError() {
    setError(undefined);
  }

  return {
    submit,
    clearError,
    error,
    fieldErrors,
    isPending: login.isPending,
  };
}
