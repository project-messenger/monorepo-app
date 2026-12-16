import { ROUTES } from "@/shared/config";

import { loginHrefWithReturnTo } from "../lib/return-path";

let logoutToLogin = false;

/**
 * Явный выход («Выйти»): следующая страница не должна дописывать
 * ?returnTo= к адресу входа.
 */
export function markLogoutRedirect(): void {
  logoutToLogin = true;
}

/**
 * Куда увести на вход: после явного выхода — на чистый /login, иначе
 * на /login?returnTo=<текущий путь>. Отметка срабатывает один раз.
 */
export function loginRedirectTarget(pathname: string): string {
  if (logoutToLogin) {
    logoutToLogin = false;
    return ROUTES.LOGIN;
  }
  return loginHrefWithReturnTo(pathname);
}
