import type { QueryClient } from "@tanstack/react-query";

import { sessionQueryKey, type User } from "@/shared/api";

import { isPrivateQuery, clearSessionStorage } from "./handle-expired-session";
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
  options?: { isCurrent?: () => boolean; expectedSessionVersion?: number },
): Promise<boolean> {
  if (
    options?.expectedSessionVersion !== undefined &&
    getSessionVersion(queryClient) !== options.expectedSessionVersion
  ) {
    return false;
  }
  const cachedOwnerAtStart = getCachedSessionOwnerId(queryClient);
  const operationVersion = beginSessionOperation(queryClient, "store");
  if (operationVersion === null) return false;
  // Login / explicit account replacement is confirmed before this cache commit,
  // so mutations from the previously cached owner become stale immediately.
  bumpSessionVersion(queryClient);
  const isCurrent = () =>
    getSessionOperationVersion(queryClient) === operationVersion &&
    getCachedSessionOwnerId(queryClient) === cachedOwnerAtStart &&
    (options?.isCurrent?.() ?? true);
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
    setDirectMessageDraftOwner(user.id);
    clearSessionStorage();
    setSessionOwnerId(queryClient, user.id);
    setSessionNeedsVerification(queryClient, false);
    queryClient.setQueryData(sessionQueryKey, user);
    finishSessionOperation(queryClient, operationVersion);
    return true;
  } catch (error) {
    finishSessionOperation(queryClient, operationVersion);
    throw error;
  }
}
