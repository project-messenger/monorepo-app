import type { Query, QueryClient } from "@tanstack/react-query";
import type { useRouter } from "next/navigation";

import { sessionQueryKey } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { markLogoutRedirect } from "./logout-redirect";
import {
  beginSessionOperation,
  bumpSessionVersion,
  getCachedSessionOwnerId,
  finishSessionOperation,
  getSessionOperationVersion,
  getSessionVersion,
  setSessionNeedsVerification,
  setSessionOwnerId,
} from "./session-version";
import {
  ensureDirectMessageDraftStoreHydrated,
  setDirectMessageDraftOwner,
} from "./session-drafts";

type SessionRouter = Pick<ReturnType<typeof useRouter>, "replace">;

export function isPrivateQuery(query: Query): boolean {
  return (
    query.queryKey[0] !== sessionQueryKey[0] &&
    query.meta?.visibility !== "public"
  );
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
  options?: {
    explicitLogout?: boolean;
    isCurrent?: () => boolean;
    expectedSessionVersion?: number;
  },
): Promise<boolean> {
  if (
    options?.expectedSessionVersion !== undefined &&
    getSessionVersion(queryClient) !== options.expectedSessionVersion
  ) {
    return false;
  }
  const cachedOwnerAtStart = getCachedSessionOwnerId(queryClient);
  const operationVersion = beginSessionOperation(
    queryClient,
    options?.explicitLogout === true ? "logout" : "clear",
  );
  if (operationVersion === null) return false;
  // The server has confirmed logout already. Invalidate old mutation results
  // immediately, even while cancellation and local cleanup are still pending.
  if (options?.explicitLogout === true) bumpSessionVersion(queryClient);
  const isCurrent = () =>
    getSessionOperationVersion(queryClient) === operationVersion &&
    getCachedSessionOwnerId(queryClient) === cachedOwnerAtStart &&
    (options?.isCurrent?.() ?? true);
  // Поздний ответ /api/auth/me не должен перезаписать null и воскресить сессию.
  try {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: sessionQueryKey }),
      queryClient.cancelQueries({ predicate: isPrivateQuery }),
      ensureDirectMessageDraftStoreHydrated(),
    ]);
    if (!isCurrent()) {
      finishSessionOperation(queryClient, operationVersion);
      return false;
    }
    queryClient.removeQueries({ predicate: isPrivateQuery });
    setDirectMessageDraftOwner(null);
    // Черновики форм в sessionStorage не должны переживать выход или истечение сессии.
    clearSessionStorage();
    // Ставим признак после очистки: она же удаляет устаревший признак прошлого
    // выхода перед истечением следующей сессии.
    if (options?.explicitLogout === true) markLogoutRedirect(queryClient);
    // A passive session end becomes final only after cache cleanup. Explicit
    // logout was versioned at start because its server response already won.
    if (options?.explicitLogout !== true) bumpSessionVersion(queryClient);
    setSessionOwnerId(queryClient, null);
    setSessionNeedsVerification(queryClient, false);
    queryClient.setQueryData(sessionQueryKey, null);
    finishSessionOperation(queryClient, operationVersion);
    return true;
  } catch (error) {
    finishSessionOperation(queryClient, operationVersion);
    throw error;
  }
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
