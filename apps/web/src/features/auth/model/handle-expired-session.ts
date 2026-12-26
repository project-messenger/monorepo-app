import type { Query, QueryClient } from "@tanstack/react-query";
import type { useRouter } from "next/navigation";

import { sessionQueryKey } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { markLogoutRedirect } from "./logout-redirect";
import { bumpSessionVersion, getSessionVersion } from "./session-version";

type SessionRouter = Pick<ReturnType<typeof useRouter>, "replace">;

export function isPrivateQuery(query: Query): boolean {
  return (
    query.queryKey[0] !== sessionQueryKey[0] &&
    query.meta?.visibility !== "public"
  );
}

/**
 * Удаляет только приватные query. Публичные данные (например, предпросмотр
 * приглашения) остаются активными и не запрашиваются повторно при смене сессии.
 */
export async function clearPrivateQueries(
  queryClient: QueryClient,
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  await queryClient.cancelQueries({ predicate: isPrivateQuery });
  if (!isCurrent()) return false;
  queryClient.removeQueries({ predicate: isPrivateQuery });
  return true;
}

const PROJECT_DRAFT_PREFIX = "create-project-draft:";

export function clearSessionStorage(): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    const keysToRemove: string[] = [];
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index);
      if (key !== null && key.startsWith(PROJECT_DRAFT_PREFIX)) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    return;
  }
}

/** Сбрасывает сессию и приватный кэш, не затрагивая публичные query. */
export async function clearSession(
  queryClient: QueryClient,
  options?: { explicitLogout?: boolean },
): Promise<boolean> {
  // Очистка завершает текущую сессию и сразу меняет версию, чтобы параллельный
  // вход уже считался новой сессией.
  const operationVersion = bumpSessionVersion(queryClient);
  const isCurrent = () => getSessionVersion(queryClient) === operationVersion;
  // Поздний ответ /api/auth/me не должен перезаписать null и воскресить сессию.
  await queryClient.cancelQueries({ queryKey: sessionQueryKey });
  if (!isCurrent()) return false;
  if (!(await clearPrivateQueries(queryClient, isCurrent))) return false;
  if (!isCurrent()) return false;
  // Черновики форм в sessionStorage не должны переживать выход или истечение сессии.
  clearSessionStorage();
  // Ставим признак после очистки: она же удаляет устаревший признак прошлого
  // выхода перед истечением следующей сессии.
  if (options?.explicitLogout === true) markLogoutRedirect(queryClient);
  queryClient.setQueryData(sessionQueryKey, null);
  return true;
}

/**
 * Истёкшая сессия или выход с явным адресом: чистим приватный кэш, сбрасываем
 * сессию и делаем переданный переход.
 */
export async function handleExpiredSession(
  queryClient: QueryClient,
  router: SessionRouter,
  redirectTo: string = ROUTES.LOGIN,
): Promise<void> {
  if (await clearSession(queryClient)) router.replace(redirectTo);
}
