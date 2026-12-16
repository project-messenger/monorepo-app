"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { ApiError, useAuthControllerLogout } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { handleExpiredSession } from "./handle-expired-session";
import { markLogoutRedirect } from "./logout-redirect";

type UseLogoutOptions = {
  // Куда увести после выхода вместо /login (например, обратно на страницу приглашения).
  redirectTo?: string;
};

/**
 * Выход: POST /api/auth/logout. И успешный выход, и 401 ведут через
 * handleExpiredSession: чистим кэш и уводим на /login (или на
 * options.redirectTo, если задан), чтобы следующий пользователь на этом
 * устройстве не увидел чужие данные.
 *
 * Отметку markLogoutRedirect() ставит, когда финальный адрес выхода — /login
 * (redirectTo не задан или равен ROUTES.LOGIN), чтобы guard и обзор после
 * обнуления сессии не добавляли ?returnTo=; выход на другой адрес (например,
 * обратно на страницу приглашения) отметки не ставит.
 *
 * Промис очистки сессии возвращается из onSuccess/onError, поэтому
 * mutateAsync завершается после сброса кэша.
 */
export function useLogout(options?: UseLogoutOptions) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const redirectTo = options?.redirectTo;

  const finishLogout = () => {
    const target = redirectTo ?? ROUTES.LOGIN;
    if (target === ROUTES.LOGIN) markLogoutRedirect();
    return handleExpiredSession(queryClient, router, target);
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
