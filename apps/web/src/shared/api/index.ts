// Клиент бэкенда (apps/api). Хуки и типы генерирует Orval в ./generated
// (`pnpm --filter web generate-api`), все запросы идут через apiFetch из ./http.
export * from "./generated";
export type * from "./generated/model";
export { ApiError, type ErrorType } from "./http";
export { sessionQueryKey, useSession } from "./use-session";
export { normalizeGithubInstallationId } from "./installation-id";

export {
  connectRealtimeSocket,
  disconnectRealtimeSocket,
  getRealtimeSocket,
  sendChatMessage,
} from "./socket";
