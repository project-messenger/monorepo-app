"use client";

import { useQueryClient } from "@tanstack/react-query";

import { sessionQueryKey, useAuthControllerLogout } from "@/shared/api";

/**
 * Выход: POST /api/auth/logout, затем чистим кэш, чтобы следующий
 * пользователь на этом устройстве не увидел чужие данные.
 */
export function useLogout() {
  const queryClient = useQueryClient();

  return useAuthControllerLogout({
    mutation: {
      onSuccess: () => {
        queryClient.removeQueries({
          predicate: (query) => query.queryKey[0] !== sessionQueryKey[0],
        });
        queryClient.setQueryData(sessionQueryKey, null);
      },
    },
  });
}
