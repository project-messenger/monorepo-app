"use client";

import { useCallback, useRef, useState } from "react";

import { useAuthControllerLogin, type User } from "@/shared/api";

import {
  authErrorCodeOf,
  authServerFieldErrors,
  authStatusErrorMessage,
} from "../errors/auth-api-errors";
import type { LoginData } from "./schemas";
import { useResetOnPageRestore } from "./use-reset-on-page-restore";
import type { AuthFormFieldName } from "./types";

type UseLoginParams = {
  onAuthenticated: (user: User) => void;
  onEmailNotVerified: (email: string, password: string) => void;
};

type FieldErrors = NonNullable<ReturnType<typeof authServerFieldErrors>>;

/**
 * Вход: POST /api/auth/login. При успехе хук только зовёт `onAuthenticated`
 * с пользователем; переход выполняет guest AuthGuard. 403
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
  // Сброс формы при смене pathname/восстановлении Activity увеличивает
  // поколение: поздний ответ запроса не должен писать ошибку в очищенную форму.
  const resetGeneration = useRef(0);

  async function submit(data: LoginData) {
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    const generation = resetGeneration.current;
    setError(undefined);
    setFieldErrors(undefined);

    let user: User;

    try {
      user = await login.mutateAsync({ data });
    } catch (caught) {
      // Сначала отбрасываем ответ сброшенной попытки: даже 403 не должен
      // возвращать очищенную форму на экран подтверждения email.
      if (generation !== resetGeneration.current) return;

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

  const resetOnRestore = useCallback(() => {
    resetGeneration.current += 1;
    clearError();
  }, [clearError]);

  // Экземпляр формы переживает soft-navigation и скрытие Activity: при
  // возврате на страницу и восстановлении из Activity сбрасываем серверные
  // ошибки прошлой попытки и отменяем запись позднего ответа.
  useResetOnPageRestore(resetOnRestore);

  return {
    submit,
    clearError,
    error,
    fieldErrors,
    isPending: login.isPending,
  };
}
