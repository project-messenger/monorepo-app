import type { QueryClient } from "@tanstack/react-query";

const sessionVersions = new WeakMap<QueryClient, number>();

/**
 * Текущая версия сессии для данного QueryClient. Версия увеличивается при
 * входе и очистке сессии, чтобы поздние ответы и сохранённое состояние форм
 * старой сессии не переносились в новую, даже если пользователь тот же.
 */
export function getSessionVersion(queryClient: QueryClient): number {
  return sessionVersions.get(queryClient) ?? 0;
}

/**
 * Увеличивает версию сессии для данного QueryClient и возвращает новое
 * значение.
 */
export function bumpSessionVersion(queryClient: QueryClient): number {
  const next = (sessionVersions.get(queryClient) ?? 0) + 1;
  sessionVersions.set(queryClient, next);
  return next;
}
