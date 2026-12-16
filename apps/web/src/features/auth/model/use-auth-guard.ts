"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";

import {
  getWorkspacesControllerFindMineQueryOptions,
  useSession,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { getAuthDestination } from "./auth-destination";
import { loginRedirectTarget } from "./logout-redirect";

export type AuthGuardMode = "protected" | "guest";

export type AuthGuardState =
  | { kind: "pending" }
  | { kind: "allowed" }
  | { kind: "error"; retry: () => void };

/**
 * Состояние guard'а по сессии: pending, пока сессия проверяется или идёт
 * переход, allowed — когда можно рендерить children, error — с кнопкой
 * повтора. Реальные переходы делает эффект, чтобы не дёргать роутер во время
 * рендера. Сессия приходит параметром из ui: контекст живёт в AuthProvider
 * (сегмент ui), а логика остаётся в model. Ошибка фонового refetch при уже
 * загруженных данных сессии не переключает в error — guard сохраняет прошлое
 * решение (TanStack держит последние успешные данные рядом с ошибкой).
 * Без сессии уводим на вход: после явного выхода — на чистый /login, иначе
 * на /login?returnTo=<текущий путь> (адрес решает loginRedirectTarget).
 */
export function useAuthGuard(
  mode: AuthGuardMode,
  session: ReturnType<typeof useSession>,
): AuthGuardState {
  const router = useRouter();
  const queryClient = useQueryClient();
  const redirectedRef = useRef(false);
  const pathname = usePathname();

  useEffect(() => {
    if (session.isPending || (session.error && session.data == null)) return;
    if (mode === "protected") {
      // Нет сессии: на вход — после явного выхода на чистый /login, иначе на
      // /login?returnTo=<текущий путь>; адрес решает loginRedirectTarget.
      if (session.data == null) router.replace(loginRedirectTarget(pathname));
      return;
    }
    // Гость с сессией: в первое пространство, списка нет — на экран создания пространства (/create-workspace).
    if (session.data == null || redirectedRef.current) return;
    redirectedRef.current = true;
    let cancelled = false;
    queryClient
      .fetchQuery(getWorkspacesControllerFindMineQueryOptions())
      .then((workspaces) => {
        if (cancelled) return;
        router.replace(getAuthDestination(workspaces));
      })
      .catch(() => {
        if (cancelled) return;
        router.replace(ROUTES.OVERVIEW);
      });
    return () => {
      cancelled = true;
      // Cleanup сбрасывает флаг, чтобы повторный запуск эффекта мог заново
      // начать переход (иначе StrictMode-двойной эффект или смена session.data
      // оставили гостя на «Загрузка…» навсегда).
      redirectedRef.current = false;
    };
  }, [
    session.isPending,
    session.error,
    session.data,
    mode,
    pathname,
    router,
    queryClient,
  ]);

  if (session.isPending) return { kind: "pending" };
  if (session.error && session.data == null) {
    return { kind: "error", retry: () => void session.refetch() };
  }
  if (mode === "protected" && session.data == null) {
    return { kind: "pending" };
  }
  if (mode === "guest" && session.data != null) {
    return { kind: "pending" };
  }
  return { kind: "allowed" };
}
