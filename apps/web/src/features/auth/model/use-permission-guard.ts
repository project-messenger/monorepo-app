"use client";

import { useEffect, useRef, useState } from "react";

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

// При первоначальной проверке кэш только удерживает loader до
// `isFetchedAfterMount`: доступ выдаётся лишь после успешной свежей проверки
// с достаточной ролью. Ошибка первоначальной проверки: 403/404 → denied,
// остальные (включая 500, сеть, 408/429/401) → error. Сохранение доступа при
// временной ошибке (сеть/408/429/5xx) работает только при фоновой
// перепроверке уже открытой страницы: 403/404 → denied, 401 и прочие
// не-временные 4xx → error. При недостаточной роли успешной проверки → denied.
export function usePermissionGuard(
  allowedRoles: readonly WorkspaceRole[],
): PermissionGuardState {
  const params = useParams();
  const router = useRouter();
  const redirectedRef = useRef(false);
  const [openedWorkspaceId, setOpenedWorkspaceId] = useState<string | null>(
    null,
  );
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
  const errorStatus: number | null =
    workspaceQuery.isError && workspaceQuery.error instanceof ApiError
      ? workspaceQuery.error.status
      : null;
  const isAlreadyOpened =
    workspaceId !== null && openedWorkspaceId === workspaceId;
  let state: PermissionGuardState;
  if (workspaceId === null) {
    state = { kind: "error" };
  } else if (role === undefined) {
    state = workspaceQuery.isError ? { kind: "error" } : { kind: "loading" };
  } else if (!workspaceQuery.isFetchedAfterMount) {
    // Любая роль из кэша не даёт решения до завершения свежей перепроверки
    // после монтирования (включая уже идущий запрос).
    state = { kind: "loading" };
  } else if (workspaceQuery.isError && !isAlreadyOpened) {
    // Ошибка первоначальной проверки: children ещё не открыты, доступ по
    // кэшу не выдаётся ни при 500, ни при сети/408/429/401.
    if (errorStatus === 403 || errorStatus === 404) {
      state = { kind: "denied" };
    } else {
      state = { kind: "error" };
    }
  } else if (workspaceQuery.isError) {
    // Ошибка фонового refetch уже открытой страницы: доступ сохраняется
    // только при временной ошибке (сеть/408/429/5xx).
    if (
      errorStatus === null ||
      errorStatus >= 500 ||
      errorStatus === 408 ||
      errorStatus === 429
    ) {
      state = { kind: "allowed" };
    } else if (errorStatus === 403 || errorStatus === 404) {
      state = { kind: "denied" };
    } else {
      state = { kind: "error" };
    }
  } else if (allowedRoles.includes(role)) {
    state = { kind: "allowed" };
  } else {
    state = { kind: "denied" };
  }

  const nextOpenedWorkspaceId = state.kind === "allowed" ? workspaceId : null;
  if (nextOpenedWorkspaceId !== openedWorkspaceId) {
    setOpenedWorkspaceId(nextOpenedWorkspaceId);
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
