"use client";

import { useEffect, useRef } from "react";

import { useParams, useRouter } from "next/navigation";

import {
  useWorkspacesControllerFindOne,
  type WorkspaceRole,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

export type PermissionGuardState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "denied" }
  | { kind: "allowed" };

// Проверяем роль по уже загруженным данным пространства: ошибка фонового
// refetch при наличии роли не должна превращать страницу в 403 или ошибку.
export function usePermissionGuard(
  allowedRoles: readonly WorkspaceRole[],
): PermissionGuardState {
  const params = useParams();
  const router = useRouter();
  const redirectedRef = useRef(false);
  const rawWorkspaceId = params.workspaceId;
  const workspaceId =
    typeof rawWorkspaceId === "string" && rawWorkspaceId.length > 0
      ? rawWorkspaceId
      : null;
  const workspaceQuery = useWorkspacesControllerFindOne(workspaceId ?? "", {
    query: { enabled: workspaceId !== null },
  });

  const role = workspaceQuery.data?.role;
  let state: PermissionGuardState;
  if (workspaceId === null) {
    state = { kind: "error" };
  } else if (role === undefined) {
    state = workspaceQuery.isError ? { kind: "error" } : { kind: "loading" };
  } else if (allowedRoles.includes(role)) {
    state = { kind: "allowed" };
  } else {
    state = { kind: "denied" };
  }

  useEffect(() => {
    if (state.kind !== "denied") {
      redirectedRef.current = false;
      return;
    }
    if (redirectedRef.current) return;
    redirectedRef.current = true;
    router.replace(ROUTES.ACCESS_DENIED);
  }, [state.kind, router]);

  return state;
}
