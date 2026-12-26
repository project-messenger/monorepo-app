import type { QueryClient } from "@tanstack/react-query";

import { sessionQueryKey, type User } from "@/shared/api";

import {
  clearPrivateQueries,
  clearSessionStorage,
} from "./handle-expired-session";
import { bumpSessionVersion, getSessionVersion } from "./session-version";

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
): Promise<boolean> {
  // Новая сессия получает новую версию, чтобы поздние ответы и состояние форм
  // старой сессии не переносились в новую, даже если пользователь тот же.
  const operationVersion = bumpSessionVersion(queryClient);
  const isCurrent = () => getSessionVersion(queryClient) === operationVersion;
  await queryClient.cancelQueries({ queryKey: sessionQueryKey });
  if (!isCurrent()) return false;
  if (!(await clearPrivateQueries(queryClient, isCurrent))) return false;
  if (!isCurrent()) return false;
  clearSessionStorage();
  queryClient.setQueryData(sessionQueryKey, user);
  return true;
}
