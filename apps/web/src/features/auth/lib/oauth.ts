import { API_URL } from "@/shared/config";

import type { OAuthProviderId } from "../config/providers";
import { safeRelativePath } from "./return-path";

/*
 * Контракт с бэкендом (apps/api), OAuth целиком на его стороне:
 *
 *   GET  {API}/api/auth/{provider}?returnTo=/path
 *        → 302 на страницу согласия провайдера.
 *   GET  {API}/api/auth/{provider}/callback
 *        → успех: ставит httpOnly-cookie сессии, 302 на {WEB}{returnTo};
 *        → ошибка: 302 на {WEB}/login?error={код}&returnTo={путь}
 *          (returnTo — только проверенный путь, не `/`). Коды — в OAUTH_ERRORS.
 *   GET  {API}/api/auth/me      → 200 User (тип от Orval) | 401.
 *   POST {API}/api/auth/logout  → 2xx, сбрасывает cookie.
 *
 * returnTo бэкенд обязан проверять сам (только относительные пути своего
 * фронтенда) — иначе это open redirect.
 */

const DEFAULT_RETURN_TO = "/";

/**
 * Пропускает только путь внутри приложения, иначе — главная.
 *
 * Строку не проверяем вручную, а разбираем через URL: браузер выкидывает
 * табы и переводы строк и считает "\" за "/", поэтому "/<TAB>/evil.com"
 * и "/\evil.com" на деле ведут на чужой домен. Возвращаем нормализованный путь.
 */
export function safeReturnTo(value: string | null | undefined): string {
  return safeRelativePath(value) ?? DEFAULT_RETURN_TO;
}

export function buildOAuthUrl(
  provider: OAuthProviderId,
  returnTo?: string | null,
): string {
  const url = new URL(`${API_URL}/api/auth/${provider}`);
  url.searchParams.set("returnTo", safeReturnTo(returnTo));
  return url.toString();
}

export const OAUTH_ERRORS: Record<string, string> = {
  access_denied: "Вход отменён: доступ не был предоставлен.",
  oauth_failed: "Не удалось войти через провайдера. Попробуйте ещё раз.",
  account_exists:
    "Аккаунт с этим email уже есть. Войдите тем способом, которым регистрировались.",
};

export function oauthErrorMessage(code: string | null): string | null {
  if (!code) return null;
  // Только собственные ключи: иначе ?error=__proto__ вернёт Object.prototype,
  // и React упадёт, пытаясь отрендерить объект.
  return Object.hasOwn(OAUTH_ERRORS, code)
    ? OAUTH_ERRORS[code]
    : OAUTH_ERRORS.oauth_failed;
}
