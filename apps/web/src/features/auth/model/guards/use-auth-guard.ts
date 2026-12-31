"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import {
  getWorkspacesControllerFindMineQueryOptions,
  useSession,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { safeRelativePath } from "../../lib/return-path";
import { getAuthDestination } from "./auth-destination";
import { clearSessionStorage } from "../session/handle-expired-session";
import { loginRedirectTarget } from "../session/logout-redirect";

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
 * на /login?returnTo=<текущий путь с query-параметрами> (адрес решает
 * loginRedirectTarget).
 * Гость с сессией: при валидном returnTo возвращаемся на исходный адрес, иначе
 * — на первое пространство (переход после входа не перебивается).
 */
export function useAuthGuard(
  mode: AuthGuardMode,
  session: ReturnType<typeof useSession>,
  options: {
    allowAuthenticatedOnPaths?: readonly string[];
    sessionNeedsVerification?: boolean;
    sessionOwnerTransitioning?: boolean;
  } = {},
): AuthGuardState {
  const router = useRouter();
  const queryClient = useQueryClient();
  const redirectedRef = useRef(false);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const normalizedPathname =
    pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const isAuthenticatedRouteAllowed =
    mode === "guest" &&
    options.allowAuthenticatedOnPaths?.includes(normalizedPathname) === true;
  const isSessionOwnerTransitioning =
    options.sessionOwnerTransitioning === true;
  const isSessionVerificationRequired =
    options.sessionNeedsVerification === true;
  const isSessionErrorBlocking =
    session.error != null &&
    session.data == null &&
    !(mode === "guest" && isSessionVerificationRequired);
  const isGuardBlocked =
    isSessionOwnerTransitioning ||
    (mode === "protected" && isSessionVerificationRequired);

  useEffect(() => {
    if (isAuthenticatedRouteAllowed) {
      redirectedRef.current = false;
      return;
    }
    if (session.isPending || isGuardBlocked || isSessionErrorBlocking) {
      return;
    }
    // После неопределённого reset пользователь должен иметь возможность
    // вручную войти или повторить восстановление, даже если в кэше остался
    // прежний пользователь. Защищённые маршруты при этом остаются закрыты.
    if (mode === "guest" && isSessionVerificationRequired) return;
    if (mode === "protected") {
      // После восстановления сессии разрешаем переход при следующем выходе.
      if (session.data != null) {
        redirectedRef.current = false;
        return;
      }
      // Нет сессии: на вход — после явного выхода на чистый /login, иначе
      // на /login?returnTo=<текущий путь с query-параметрами>; адрес решает
      // loginRedirectTarget.
      if (redirectedRef.current) return;
      redirectedRef.current = true;
      // Пассивное истечение сессии переводит guard в pending и размонтирует
      // форму раньше её эффекта, поэтому черновики из sessionStorage очищаем
      // здесь; признак явного выхода (logout redirect marker) не трогаем,
      // поэтому не используем clearSession().
      clearSessionStorage();
      const search = searchParams.toString();
      const currentPath =
        search.length > 0 ? `${pathname}?${search}` : pathname;
      router.replace(loginRedirectTarget(queryClient, currentPath));
      return;
    }
    // Гость с сессией: при валидном returnTo возвращаем на исходный адрес без
    // запроса списка пространств, иначе — прежнее поведение: в первое
    // пространство, списка нет — на экран создания пространства (/create-workspace).
    if (session.data == null) {
      redirectedRef.current = false;
      return;
    }

    if (redirectedRef.current) return;
    redirectedRef.current = true;
    let cancelled = false;
    const returnTo = safeRelativePath(searchParams.get("returnTo"));
    if (returnTo !== null) {
      // Ранний возврат без cleanup оставляет redirectedRef.current = true:
      // повторный запуск эффекта в StrictMode пропускается, replace только один.
      router.replace(returnTo);
      return;
    }
    queryClient
      .query(getWorkspacesControllerFindMineQueryOptions())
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
      // оставили гостя в состоянии загрузки навсегда).
      redirectedRef.current = false;
    };
  }, [
    session.isPending,
    session.error,
    session.data,
    mode,
    pathname,
    searchParams,
    router,
    queryClient,
    isAuthenticatedRouteAllowed,
    isSessionErrorBlocking,
    isGuardBlocked,
    isSessionVerificationRequired,
  ]);

  if (isAuthenticatedRouteAllowed) return { kind: "allowed" };
  if (session.isPending) return { kind: "pending" };
  if (isSessionOwnerTransitioning) return { kind: "pending" };
  if (mode === "protected" && isSessionVerificationRequired) {
    return session.isFetching
      ? { kind: "pending" }
      : { kind: "error", retry: () => void session.refetch() };
  }
  if (isSessionErrorBlocking) {
    return { kind: "error", retry: () => void session.refetch() };
  }
  if (mode === "guest" && isSessionVerificationRequired) {
    return { kind: "allowed" };
  }
  if (mode === "protected" && session.data == null) {
    return { kind: "pending" };
  }
  if (mode === "guest" && session.data != null) {
    return { kind: "pending" };
  }
  return { kind: "allowed" };
}
