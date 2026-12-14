"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { ApiError, useAuthControllerLogout } from "@/shared/api";

import { handleExpiredSession } from "./handle-expired-session";

/**
 * Выход: POST /api/auth/logout. И успешный выход, и 401 ведут через
 * handleExpiredSession: чистим кэш и уводим на /login, чтобы следующий
 * пользователь на этом устройстве не увидел чужие данные.
 */
export function useLogout() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useAuthControllerLogout({
    mutation: {
      onSuccess: () => {
        void handleExpiredSession(queryClient, router);
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 401) {
          void handleExpiredSession(queryClient, router);
        }
      },
    },
  });
}
