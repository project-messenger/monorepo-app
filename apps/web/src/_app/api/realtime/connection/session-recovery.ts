import type { QueryClient } from "@tanstack/react-query";

import {
  ApiError,
  authControllerMe,
  sessionQueryKey,
  type User,
} from "@/shared/api";
import {
  bumpSessionVersion,
  clearSession,
  getSessionVersion,
  storeSessionUser,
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
    // Успешная проверка также делает более раннюю очистку устаревшей.
    bumpSessionVersion(queryClient);
    return "valid";
  }
  if (user) {
    return (await storeSessionUser(queryClient, user))
      ? "changed"
      : "cancelled";
  }
  return (await clearSession(queryClient)) ? "expired" : "cancelled";
}

export { recoverSession };
