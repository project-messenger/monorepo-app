import type { QueryClient } from "@tanstack/react-query";

import { sessionQueryKey, type User } from "@/shared/api";

import {
  clearPrivateQueries,
  clearSessionStorage,
} from "./handle-expired-session";
import { bumpSessionVersion } from "./session-version";

/**
 * Записывает пользователя в кэш сессии после входа: отменяет активные
 * приватные запросы и удаляет их, чтобы следующий пользователь не увидел
 * приватные данные предыдущего. Публичные query остаются без изменений.
 * Очищает sessionStorage, чтобы свежий вход не восстановил черновики
 * из истёкшей сессии на защищённой странице.
 */
export async function storeSessionUser(
  queryClient: QueryClient,
  user: User,
): Promise<void> {
  // Новая сессия получает новую версию, чтобы поздние ответы и состояние форм
  // старой сессии не переносились в новую, даже если пользователь тот же.
  bumpSessionVersion(queryClient);
  clearSessionStorage();
  await Promise.all([
    queryClient.cancelQueries({ queryKey: sessionQueryKey }),
    clearPrivateQueries(queryClient),
  ]);
  queryClient.setQueryData(sessionQueryKey, user);
}
