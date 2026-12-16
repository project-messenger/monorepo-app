import { ROUTES } from "@/shared/config";

// Origin-заглушка: на нём разбираем путь так же, как это сделает браузер.
const PARSE_BASE = "http://return-to.invalid";

// Страницы входа и регистрации: после входа получится петля, не пропускаем.
const AUTH_PATHS: readonly string[] = [ROUTES.LOGIN, ROUTES.REGISTER];

/**
 * Пропускает только путь внутри приложения, иначе — null.
 *
 * Строку не проверяем вручную, а разбираем через URL: браузер выкидывает
 * табы и переводы строк и считает "\" за "/", поэтому "/<TAB>/evil.com"
 * и "/\evil.com" на деле ведут на чужой домен. Возвращаем нормализованный путь.
 */
export function safeRelativePath(
  value: string | null | undefined,
): string | null {
  if (!value || !value.startsWith("/")) return null;

  let url: URL;
  try {
    url = new URL(value, PARSE_BASE);
  } catch {
    return null;
  }
  if (url.origin !== PARSE_BASE) return null;
  // Нормализация может сама собрать "//": "/.//evil.com" → "//evil.com".
  if (url.pathname.startsWith("//")) return null;
  // Возврат на /login или /register после входа — петля.
  // Завершающий слэш (`/login/`) — тот же экран входа, поэтому сравниваем без него.
  // Корень "/" после нормализации даёт "", поэтому проверка его не задевает.
  const normalizedPathname = url.pathname.replace(/\/+$/, "");
  if (AUTH_PATHS.includes(normalizedPathname)) return null;

  return url.pathname + url.search + url.hash;
}

/** Guard кладёт сюда адрес, куда вернуть человека после входа. */
export function loginHrefWithReturnTo(pathname: string): string {
  return `${ROUTES.LOGIN}?returnTo=${encodeURIComponent(pathname)}`;
}
