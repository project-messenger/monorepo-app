import type { QueryClient } from "@tanstack/react-query";

import { ROUTES } from "@/shared/config";

import { loginHrefWithReturnTo } from "../../lib/return-path";

const explicitLogoutQueryKey = ["auth", "explicit-logout"] as const;

/**
 * Явный выход («Выйти»): страница входа не должна дописывать ?returnTo=.
 * Признак живёт в текущем QueryClient, поэтому несколько guard'ов читают одно
 * значение; обычная очистка сессии удаляет его перед следующим входом.
 */
export function markLogoutRedirect(queryClient: QueryClient): void {
  queryClient.setQueryData(explicitLogoutQueryKey, true);
}

/**
 * Куда увести на вход: после явного выхода — на чистый /login, иначе
 * на /login?returnTo=<текущий путь>. Чтение не сбрасывает признак: переход не
 * зависит от того, какой из нескольких consumers выполнился первым.
 */
export function loginRedirectTarget(
  queryClient: QueryClient,
  pathname: string,
): string {
  const explicitLogout = queryClient.getQueryData<boolean>(
    explicitLogoutQueryKey,
  );
  if (explicitLogout === true) return ROUTES.LOGIN;
  return loginHrefWithReturnTo(pathname);
}
