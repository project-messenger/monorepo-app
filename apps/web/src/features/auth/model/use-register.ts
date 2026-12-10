"use client";

import { useState } from "react";

import { useAuthControllerRegister } from "@/shared/api";

import {
  authServerFieldErrors,
  authStatusErrorMessage,
} from "./auth-api-errors";
import type { RegisterData } from "./schemas";

type UseRegisterParams = {
  onAccepted: (email: string, password: string) => void;
};

type FieldErrors = NonNullable<ReturnType<typeof authServerFieldErrors>>;

/**
 * Регистрация: POST /api/auth/register. Навигацией занимается AuthFlow —
 * при успехе хук только зовёт `onAccepted` с email и паролем формы.
 * Ошибки разбираются так же, как в остальных auth-формах: поля — через
 * `authServerFieldErrors`, общий текст — через `authStatusErrorMessage`.
 */
export function useRegister(params: UseRegisterParams) {
  const register = useAuthControllerRegister();
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>();

  async function submit(data: RegisterData) {
    setError(undefined);
    setFieldErrors(undefined);

    try {
      await register.mutateAsync({ data });
    } catch (caught) {
      const serverFieldErrors = authServerFieldErrors(caught);
      if (serverFieldErrors) {
        setFieldErrors(serverFieldErrors);
        return;
      }

      const statusMessage = authStatusErrorMessage(caught);
      if (statusMessage) setError(statusMessage);
      return;
    }

    params.onAccepted(data.email, data.password);
  }

  return {
    submit,
    error,
    fieldErrors,
    isPending: register.isPending,
  };
}
