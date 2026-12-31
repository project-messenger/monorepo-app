import type { QueryClient } from "@tanstack/react-query";

import type { User } from "@/shared/api";

import {
  applySessionTransition,
  type SessionTransitionOptions,
} from "./handle-expired-session";

/**
 * Записывает пользователя в кэш сессии после входа, очищая приватный
 * кэш и черновики предыдущего владельца.
 */
export function storeSessionUser(
  queryClient: QueryClient,
  user: User,
  options?: SessionTransitionOptions,
): Promise<boolean> {
  return applySessionTransition(queryClient, { kind: "store", user }, options);
}
