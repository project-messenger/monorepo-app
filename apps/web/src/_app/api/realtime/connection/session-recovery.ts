import type { QueryClient } from "@tanstack/react-query";

import {
  ApiError,
  authControllerMe,
  sessionQueryKey,
  type User,
} from "@/shared/api";
import { isPrivateQuery } from "@/features/auth";

type SessionRecoveryResult =
  "valid" | "expired" | "changed" | "unavailable" | "cancelled";

/** Перепроверяет сессию после отказа WebSocket-сервера. */
async function recoverSession(
  queryClient: QueryClient,
  userId: string,
  signal: AbortSignal,
): Promise<SessionRecoveryResult> {
  function isCurrentSession() {
    return (
      !signal.aborted &&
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
    return "valid";
  }

  await queryClient.cancelQueries({
    predicate: (query) =>
      query.queryKey[0] === sessionQueryKey[0] || isPrivateQuery(query),
  });

  if (!isCurrentSession()) {
    return "cancelled";
  }

  queryClient.removeQueries({
    predicate: isPrivateQuery,
  });

  queryClient.setQueryData(sessionQueryKey, user);

  return user ? "changed" : "expired";
}

export { recoverSession };
