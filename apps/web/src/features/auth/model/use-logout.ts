"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { ApiError, useAuthControllerLogout } from "@/shared/api";

import { handleExpiredSession } from "./handle-expired-session";

type UseLogoutOptions = {
  // Куда увести после выхода вместо /login (например, обратно на страницу приглашения).
  redirectTo?: string;
};

/**
 * Выход: POST /api/auth/logout. И успешный выход, и 401 ведут через
 * handleExpiredSession: чистим кэш и уводим на /login (или на
 * options.redirectTo, если задан), чтобы следующий пользователь на этом
 * устройстве не увидел чужие данные.
 */
export function useLogout(options?: UseLogoutOptions) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const redirectTo = options?.redirectTo;

  return useAuthControllerLogout({
    mutation: {
      onSuccess: () => {
        void handleExpiredSession(queryClient, router, redirectTo);
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 401) {
          void handleExpiredSession(queryClient, router, redirectTo);
        }
      },
    },
  });
}
