"use client";

import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";

import {
  getSessionCoordinatorRevision,
  subscribeSessionCoordinator,
} from "./session-version";

/** Subscribe React providers and guards to the in-memory session coordinator. */
export function useSessionCoordinatorRevision(
  queryClient: QueryClient,
): number {
  return useSyncExternalStore(
    (listener) => subscribeSessionCoordinator(queryClient, listener),
    () => getSessionCoordinatorRevision(queryClient),
    () => 0,
  );
}
