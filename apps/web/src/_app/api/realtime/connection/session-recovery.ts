import type { QueryClient } from "@tanstack/react-query";

import {
  ApiError,
  authControllerMe,
  sessionQueryKey,
  type User,
} from "@/shared/api";
import {
  clearSession,
  getCachedSessionOwnerId,
  getSessionVersion,
  storeSessionUser,
  supersedePendingSessionClear,
} from "@/features/auth";

type SessionRecoveryResult =
  "valid" | "expired" | "changed" | "unavailable" | "cancelled";

/** Перепроверяет сессию после отказа WebSocket-сервера. */
async function recoverSession(
  queryClient: QueryClient,
  userId: string,
  signal: AbortSignal,
): Promise<SessionRecoveryResult> {
  const startingSessionVersion = getSessionVersion(queryClient);
  function isCurrentSession() {
    return (
      !signal.aborted &&
      getSessionVersion(queryClient) === startingSessionVersion &&
      queryClient.getQueryData<User | null>(sessionQueryKey)?.id === userId
    );
  }

  if (!isCurrentSession()) {
    return "cancelled";
  }

  let user: User | null;

  try {
    user = await authControllerMe({ signal });
  } catch (error) {
    if (!isCurrentSession()) {
      return "cancelled";
    }

    if (!(error instanceof ApiError) || error.status !== 401) {
      return "unavailable";
    }

    user = null;
  }

  if (!isCurrentSession()) {
    return "cancelled";
  }

  if (user?.id === userId) {
    // Same-user recovery cancels a stale clear/store without invalidating
    // mutations that belong to this still-current authenticated session.
    supersedePendingSessionClear(queryClient);
    return "valid";
  }
  if (user) {
    return (await storeSessionUser(queryClient, user, {
      expectedSessionVersion: startingSessionVersion,
      isCurrent: () =>
        !signal.aborted && getCachedSessionOwnerId(queryClient) === userId,
    }))
      ? "changed"
      : "cancelled";
  }
  return (await clearSession(queryClient, {
    expectedSessionVersion: startingSessionVersion,
    isCurrent: () =>
      !signal.aborted && getCachedSessionOwnerId(queryClient) === userId,
  }))
    ? "expired"
    : "cancelled";
}

export { recoverSession };
