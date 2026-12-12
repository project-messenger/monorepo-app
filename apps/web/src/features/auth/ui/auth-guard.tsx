"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { getWorkspacesControllerFindMineQueryOptions } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";

import { getAuthDestination } from "../model/auth-destination";
import { useAuth } from "./auth-provider";

export type AuthGuardMode = "protected" | "guest";

type AuthGuardState =
  | { kind: "pending" }
  | { kind: "allowed" }
  | { kind: "error"; retry: () => void };

const LOADING_TEXT = "Загрузка…";
const ERROR_TEXT = "Не удалось проверить сессию. Попробуйте ещё раз.";
const RETRY_TEXT = "Повторить";

/**
 * Состояние guard'а по сессии: pending, пока сессия проверяется или идёт
 * переход, allowed — когда можно рендерить children, error — с кнопкой
 * повтора. Реальные переходы делает эффект, чтобы не дёргать роутер во время
 * рендера.
 */
function useAuthGuard(mode: AuthGuardMode): AuthGuardState {
  const session = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const redirectedRef = useRef(false);

  useEffect(() => {
    if (session.isPending || session.error) return;
    if (mode === "protected") {
      if (session.data == null) router.replace(ROUTES.LOGIN);
      return;
    }
    // Гость с сессией: в первое пространство, списка нет — на создание.
    if (session.data == null || redirectedRef.current) return;
    redirectedRef.current = true;
    queryClient
      .fetchQuery(getWorkspacesControllerFindMineQueryOptions())
      .then((workspaces) => router.replace(getAuthDestination(workspaces)))
      .catch(() => router.replace(ROUTES.CREATE_WORKSPACE));
  }, [
    session.isPending,
    session.error,
    session.data,
    mode,
    router,
    queryClient,
  ]);

  if (session.isPending) return { kind: "pending" };
  if (session.error) {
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

/**
 * Ограждение страницы по сессии: `protected` пускает только вошедших (иначе
 * уводит на вход), `guest` — только невошедших (вошедшего уводит в его
 * пространство). До решения о перехвате children не рендерятся — без мигания.
 */
function AuthGuard({
  children,
  mode,
}: {
  children: ReactNode;
  mode: AuthGuardMode;
}) {
  const state = useAuthGuard(mode);

  if (state.kind === "pending") {
    return <p role="status">{LOADING_TEXT}</p>;
  }
  if (state.kind === "error") {
    return (
      <>
        <p role="alert">{ERROR_TEXT}</p>
        <Button onClick={state.retry}>{RETRY_TEXT}</Button>
      </>
    );
  }
  return children;
}

export { AuthGuard };
