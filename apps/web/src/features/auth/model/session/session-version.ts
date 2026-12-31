import type { QueryClient } from "@tanstack/react-query";

import { sessionQueryKey, type User } from "@/shared/api";

type SessionState = {
  /** Changes only when a login is confirmed or a session clear is committed. */
  version: number;
  lastSessionReplacementVersion: number;
  /** Invalidates an older asynchronous cache/session transition. */
  operationVersion: number;
  operationKind: "clear" | "logout" | "store" | null;
  /** undefined means the current QueryClient has not established an owner yet. */
  ownerId: string | null | undefined;
  needsVerification: boolean;
  revision: number;
  listeners: Set<() => void>;
};

const states = new WeakMap<QueryClient, SessionState>();

function stateFor(queryClient: QueryClient): SessionState {
  let state = states.get(queryClient);
  if (!state) {
    state = {
      version: 0,
      lastSessionReplacementVersion: 0,
      operationVersion: 0,
      operationKind: null,
      ownerId: undefined,
      needsVerification: false,
      revision: 0,
      listeners: new Set(),
    };
    states.set(queryClient, state);
  }
  return state;
}

function notify(state: SessionState): void {
  state.revision += 1;
  state.listeners.forEach((listener) => listener());
}

/** Version of the authenticated session, used by in-flight user mutations. */
export function getSessionVersion(queryClient: QueryClient): number {
  return stateFor(queryClient).version;
}

/** Marks a confirmed login/account transition or a committed session clear. */
export function bumpSessionVersion(
  queryClient: QueryClient,
  reason: "replacement" | "passive-clear" = "replacement",
): number {
  const state = stateFor(queryClient);
  state.version += 1;
  if (reason === "replacement") {
    state.lastSessionReplacementVersion = state.version;
  }
  notify(state);
  return state.version;
}

export function hasSessionBeenReplacedSince(
  queryClient: QueryClient,
  version: number,
): boolean {
  return stateFor(queryClient).lastSessionReplacementVersion > version;
}

/** Starts a cache transition and makes any older transition stale. */
export function beginSessionOperation(
  queryClient: QueryClient,
  kind: "clear" | "logout" | "store",
): number | null {
  const state = stateFor(queryClient);
  // A stale 401/recovery result must not replace an explicit logout already
  // confirmed by the server. A later confirmed login may still supersede it.
  if (state.operationKind === "logout" && kind === "clear") return null;
  state.operationVersion += 1;
  state.operationKind = kind;
  notify(state);
  return state.operationVersion;
}

export function getSessionOperationVersion(queryClient: QueryClient): number {
  return stateFor(queryClient).operationVersion;
}

export function hasPendingSessionOperation(queryClient: QueryClient): boolean {
  return stateFor(queryClient).operationKind !== null;
}

/** Cancels a passive clear only; recovery must not undo an explicit logout. */
export function supersedePendingSessionClear(queryClient: QueryClient): number {
  const state = stateFor(queryClient);
  if (state.operationKind !== "clear") return state.operationVersion;
  state.operationVersion += 1;
  state.operationKind = null;
  notify(state);
  return state.operationVersion;
}

export function finishSessionOperation(
  queryClient: QueryClient,
  operationVersion: number,
): void {
  const state = stateFor(queryClient);
  if (state.operationVersion !== operationVersion) return;
  state.operationKind = null;
  notify(state);
}

export function getSessionOwnerId(
  queryClient: QueryClient,
): string | null | undefined {
  return stateFor(queryClient).ownerId;
}

/** Owner currently written by `/me`/auth handlers, before coordinator cleanup if IDs differ. */
export function getCachedSessionOwnerId(
  queryClient: QueryClient,
): string | null | undefined {
  const user = queryClient.getQueryData<User | null>(sessionQueryKey);
  return user === undefined ? undefined : (user?.id ?? null);
}

export function setSessionOwnerId(
  queryClient: QueryClient,
  ownerId: string | null,
): void {
  const state = stateFor(queryClient);
  if (state.ownerId === ownerId) return;
  state.ownerId = ownerId;
  notify(state);
}

export function sessionNeedsVerification(queryClient: QueryClient): boolean {
  return stateFor(queryClient).needsVerification;
}

export function setSessionNeedsVerification(
  queryClient: QueryClient,
  needsVerification: boolean,
): void {
  const state = stateFor(queryClient);
  if (state.needsVerification === needsVerification) return;
  state.needsVerification = needsVerification;
  notify(state);
}

/** Subscribe to changes in the in-memory session coordinator. */
export function subscribeSessionCoordinator(
  queryClient: QueryClient,
  listener: () => void,
): () => void {
  const state = stateFor(queryClient);
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

export function getSessionCoordinatorRevision(
  queryClient: QueryClient,
): number {
  return stateFor(queryClient).revision;
}
