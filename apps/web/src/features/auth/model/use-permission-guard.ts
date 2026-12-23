"use client";

import { useEffect, useRef } from "react";

import { useParams, useRouter } from "next/navigation";

import {
  ApiError,
  useWorkspacesControllerFindOne,
  type WorkspaceRole,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

export type PermissionGuardState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "denied" }
  | { kind: "allowed" };

// Достаточная роль из кэша сразу открывает доступ и остаётся доступной при
// временной ошибке фонового обновления (сеть/5xx), но не при 401/403: отзыв
// доступа или протухшая сессия не должны сохранять stale-allowed. Недостаточная
// роль из кэша не даёт 403 до завершения свежей перепроверки (включая уже
// идущий запрос), а устаревшая ошибка прошлой перепроверки не показывается до
// её завершения; если свежая перепроверка недостаточной роли упала, показываем
// ошибку, а не 403.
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
    query: {
      enabled: workspaceId !== null,
      // Роль могла измениться на сервере после записи в кэш, поэтому при
      // открытии страницы и смене пространства её нужно перепроверить,
      // не полагаясь на свежесть кэша.
      staleTime: 0,
    },
  });

  const role = workspaceQuery.data?.role;
  let state: PermissionGuardState;
  if (workspaceId === null) {
    state = { kind: "error" };
  } else if (role === undefined) {
    state = workspaceQuery.isError ? { kind: "error" } : { kind: "loading" };
  } else if (allowedRoles.includes(role)) {
    // Достоверная достаточная роль из кэша сразу открывает доступ и
    // остаётся доступной при временной ошибке фонового обновления.
    // 401/403 при refetch не считаем временной ошибкой: доступ не сохраняем.
    const refetchErrorStatus =
      workspaceQuery.isError && workspaceQuery.error instanceof ApiError
        ? workspaceQuery.error.status
        : null;
    if (refetchErrorStatus === 403) {
      state = { kind: "denied" };
    } else if (refetchErrorStatus === 401) {
      state = { kind: "error" };
    } else {
      state = { kind: "allowed" };
    }
  } else if (!workspaceQuery.isFetchedAfterMount) {
    // Недостаточная роль из кэша не даёт 403 до завершения свежей
    // перепроверки (включая уже идущий запрос). Устаревшая ошибка прошлой
    // перепроверки не должна показываться вместо loading до завершения новой.
    state = { kind: "loading" };
  } else if (workspaceQuery.isError) {
    // Если свежая перепроверка недостаточной роли упала, показываем ошибку,
    // а не 403.
    state = { kind: "error" };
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
