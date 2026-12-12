"use client";

import type { ReactNode } from "react";

import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import { useAuthGuard, type AuthGuardMode } from "../model/use-auth-guard";
import { useAuth } from "./auth-provider";

export type { AuthGuardMode } from "../model/use-auth-guard";

const LOADING_TEXT = "Загрузка…";
const ERROR_TEXT = "Не удалось проверить сессию. Попробуйте ещё раз.";
const RETRY_TEXT = "Повторить";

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
  const session = useAuth();
  const state = useAuthGuard(mode, session);

  if (state.kind === "pending") {
    return (
      <Typography as="p" role="status">
        {LOADING_TEXT}
      </Typography>
    );
  }
  if (state.kind === "error") {
    return (
      <>
        <Typography as="p" role="alert">
          {ERROR_TEXT}
        </Typography>
        <Button onClick={state.retry}>{RETRY_TEXT}</Button>
      </>
    );
  }
  return children;
}

export { AuthGuard };
