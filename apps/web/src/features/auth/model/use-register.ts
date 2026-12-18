"use client";

import { useCallback, useRef, useState } from "react";

import { useAuthControllerRegister } from "@/shared/api";

import {
  authServerFieldErrors,
  authStatusErrorMessage,
} from "./auth-api-errors";
import type { RegisterData } from "./schemas";
import { useResetOnPageRestore } from "./use-reset-on-page-restore";
import type { AuthFormFieldName } from "./types";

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
  // Двойной сабмит: Enter в поле даёт implicit submit, disabled кнопки не спасает.
  const submitInFlight = useRef(false);

  async function submit(data: RegisterData) {
    if (submitInFlight.current) return;
    submitInFlight.current = true;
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
    } finally {
      submitInFlight.current = false;
    }

    params.onAccepted(data.email, data.password);
  }

  // Правка поля сбрасывает серверную ошибку этого поля; "confirm" не имеет
  // записи в fieldErrors, а без аргумента очищаются все ошибки (старый вызов).
  const clearError = useCallback((field?: AuthFormFieldName) => {
    setError(undefined);

    if (field === undefined) {
      setFieldErrors(undefined);
      return;
    }

    if (field === "confirm") return;

    setFieldErrors((prev) => {
      if (!prev || !(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return Object.keys(next).length > 0 ? next : undefined;
    });
  }, []);

  // Экземпляр формы переживает soft-navigation и скрытие Activity: при
  // возврате на страницу и восстановлении из Activity сбрасываем серверные
  // ошибки прошлой попытки регистрации.
  useResetOnPageRestore(clearError);

  return {
    submit,
    clearError,
    error,
    fieldErrors,
    isPending: register.isPending,
  };
}
