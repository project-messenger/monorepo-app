import type { Query, QueryClient } from "@tanstack/react-query";
import type { useRouter } from "next/navigation";

import { sessionQueryKey, type User } from "@/shared/api";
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

export type SessionTransitionOptions = {
  isCurrent?: () => boolean;
  expectedSessionVersion?: number;
};

type SessionTransition =
  | { kind: "clear" }
  | { kind: "logout"; markLoginRedirect: boolean }
  | { kind: "store"; user: User };

/** Применяет актуальный переход сессии, не затрагивая публичные query. */
export async function applySessionTransition(
  queryClient: QueryClient,
  transition: SessionTransition,
  options?: SessionTransitionOptions,
): Promise<boolean> {
  if (
    options?.expectedSessionVersion !== undefined &&
    getSessionVersion(queryClient) !== options.expectedSessionVersion
  ) {
    return false;
  }

  const cachedOwnerAtStart = getCachedSessionOwnerId(queryClient);
  const operationVersion = beginSessionOperation(queryClient, transition.kind);
  if (operationVersion === null) return false;

  // Подтверждённый вход или явный выход сразу делают старые mutation-ответы
  // неактуальными, даже пока отмена запросов и очистка кэша не завершились.
  if (transition.kind !== "clear") bumpSessionVersion(queryClient);

  const isCurrent = () =>
    getSessionOperationVersion(queryClient) === operationVersion &&
    getCachedSessionOwnerId(queryClient) === cachedOwnerAtStart &&
    (options?.isCurrent?.() ?? true);

  const user = transition.kind === "store" ? transition.user : null;

  try {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: sessionQueryKey }),
      queryClient.cancelQueries({ predicate: isPrivateQuery }),
      ensureDirectMessageDraftStoreHydrated(),
    ]);

    if (!isCurrent()) return false;

    queryClient.removeQueries({ predicate: isPrivateQuery });
    const ownerId = user?.id ?? null;
    setDirectMessageDraftOwner(ownerId);
    clearSessionStorage();

    if (transition.kind === "logout" && transition.markLoginRedirect) {
      markLogoutRedirect(queryClient);
    }
    // Пассивное завершение увеличивает версию только после применения очистки.
    if (transition.kind === "clear") {
      bumpSessionVersion(queryClient, "passive-clear");
    }

    setSessionOwnerId(queryClient, ownerId);
    setSessionNeedsVerification(queryClient, false);
    queryClient.setQueryData(sessionQueryKey, user);

    return true;
  } finally {
    finishSessionOperation(queryClient, operationVersion);
  }
}

/** Сбрасывает сессию и приватный кэш, не затрагивая публичные query. */
export function clearSession(
  queryClient: QueryClient,
  options?: SessionTransitionOptions & {
    explicitLogout?: boolean;
    markLoginRedirect?: boolean;
  },
): Promise<boolean> {
  return applySessionTransition(
    queryClient,
    options?.explicitLogout === true
      ? { kind: "logout", markLoginRedirect: options.markLoginRedirect ?? true }
      : { kind: "clear" },
    options,
  );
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
