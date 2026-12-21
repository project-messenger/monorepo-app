import type { QueryClient } from "@tanstack/react-query";

import { sessionQueryKey, type User } from "@/shared/api";

import { clearPrivateQueries } from "./handle-expired-session";

/**
 * Записывает пользователя в кэш сессии после входа: отменяет активные
 * приватные запросы и удаляет их, чтобы следующий пользователь не увидел
 * приватные данные предыдущего. Публичные query остаются без изменений.
 */
export async function storeSessionUser(
  queryClient: QueryClient,
  user: User,
): Promise<void> {
  await Promise.all([
    queryClient.cancelQueries({ queryKey: sessionQueryKey }),
    clearPrivateQueries(queryClient),
  ]);
  queryClient.setQueryData(sessionQueryKey, user);
}
