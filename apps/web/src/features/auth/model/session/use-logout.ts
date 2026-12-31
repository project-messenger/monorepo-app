"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { ApiError, useAuthControllerLogout } from "@/shared/api";

import { clearSession } from "./handle-expired-session";

type UseLogoutOptions = {
  // Куда увести после выхода вместо /login (например, обратно на страницу приглашения).
  redirectTo?: string;
};

/**
 * Выход: POST /api/auth/logout. И успешный выход, и 401 очищают приватный кэш.
 * Обычный выход только сбрасывает сессию с признаком explicit logout: чистый
 * /login выбирает текущий AuthGuard либо обзор, поэтому переход выполняется
 * один раз. Для публичного приглашения options.redirectTo остаётся явным
 * переходом обратно на приглашение.
 *
 * Промис очистки сессии возвращается из onSuccess/onError, поэтому
 * mutateAsync завершается после сброса кэша.
 */
export function useLogout(options?: UseLogoutOptions) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const redirectTo = options?.redirectTo;

  const finishLogout = async () => {
    if (redirectTo === undefined) {
      return clearSession(queryClient, { explicitLogout: true });
    }

    const cleared = await clearSession(queryClient, {
      explicitLogout: true,
      markLoginRedirect: false,
    });

    if (cleared) router.replace(redirectTo);
  };

  return useAuthControllerLogout({
    mutation: {
      onSuccess: () => {
        return finishLogout();
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 401) {
          return finishLogout();
        }
      },
    },
  });
}
