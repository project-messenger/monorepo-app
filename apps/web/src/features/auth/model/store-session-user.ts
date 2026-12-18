import type { QueryClient } from "@tanstack/react-query";

import { sessionQueryKey, type User } from "@/shared/api";

/**
 * Записывает пользователя в кэш сессии после входа: отменяет активные
 * запросы и удаляет все не-session query, чтобы следующий пользователь не
 * увидел приватные данные предыдущего. Общая точка для всех способов входа.
 */
export async function storeSessionUser(
  queryClient: QueryClient,
  user: User,
): Promise<void> {
  await queryClient.cancelQueries();
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== sessionQueryKey[0],
  });
  queryClient.setQueryData(sessionQueryKey, user);
}
