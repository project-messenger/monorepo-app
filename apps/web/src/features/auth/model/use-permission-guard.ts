"use client";

import { useParams } from "next/navigation";

import {
  useWorkspacesControllerFindOne,
  type WorkspaceRole,
} from "@/shared/api";

export type PermissionGuardState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "denied"; workspaceId: string }
  | { kind: "allowed" };

// Проверяем роль по уже загруженным данным пространства: ошибка фонового
// refetch при наличии роли не должна превращать страницу в 403 или ошибку.
export function usePermissionGuard(
  allowedRoles: readonly WorkspaceRole[],
): PermissionGuardState {
  const params = useParams();
  const rawWorkspaceId = params.workspaceId;
  const workspaceId =
    typeof rawWorkspaceId === "string" && rawWorkspaceId.length > 0
      ? rawWorkspaceId
      : null;
  const workspaceQuery = useWorkspacesControllerFindOne(workspaceId ?? "", {
    query: { enabled: workspaceId !== null },
  });

  if (workspaceId === null) return { kind: "error" };

  const role = workspaceQuery.data?.role;
  if (role !== undefined) {
    if (allowedRoles.includes(role)) return { kind: "allowed" };

    return { kind: "denied", workspaceId };
  }
  if (workspaceQuery.isError) return { kind: "error" };

  return { kind: "loading" };
}
