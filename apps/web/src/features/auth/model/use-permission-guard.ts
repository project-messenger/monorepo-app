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

// Любая роль из кэша (достаточная и недостаточная) не даёт решения до
// завершения свежей перепроверки после монтирования (включая уже идущий
// запрос). При достаточной роли-кэше временная ошибка фонового обновления
// (сеть/5xx) после проверки оставляет доступ, а 401/403 — нет (403 → denied,
// 401 → error). При недостаточной роли ошибка свежей проверки → error, не 403.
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
  } else if (!workspaceQuery.isFetchedAfterMount) {
    // Любая роль из кэша не даёт решения до завершения свежей перепроверки
    // после монтирования (включая уже идущий запрос).
    state = { kind: "loading" };
  } else if (allowedRoles.includes(role)) {
    // Достаточная роль остаётся доступной при временной ошибке фонового
    // обновления (сеть/5xx) после проверки. 401/403 при refetch не считаем
    // временной ошибкой: доступ не сохраняем.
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
