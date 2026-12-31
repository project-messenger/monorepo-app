"use client";

import { type ReactNode } from "react";

import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import {
  useAuthGuard,
  type AuthGuardMode,
} from "../../model/guards/use-auth-guard";
import { useAuth } from "../provider/auth-provider";
import { AuthGuardPending } from "./auth-guard-pending";

const ERROR_TEXT = "Не удалось проверить сессию. Попробуйте ещё раз.";
const RETRY_TEXT = "Повторить";

type AuthGuardProps = {
  children: ReactNode;
  mode: AuthGuardMode;
  fullHeight?: boolean;
  allowAuthenticatedOnPaths?: readonly string[];
};

function AuthGuardContent(props: AuthGuardProps) {
  const {
    children,
    mode,
    fullHeight = false,
    allowAuthenticatedOnPaths,
  } = props;
  const session = useAuth();
  const state = useAuthGuard(mode, session, {
    allowAuthenticatedOnPaths,
    sessionNeedsVerification: session.sessionNeedsVerification,
    sessionOwnerTransitioning: session.sessionOwnerTransitioning,
  });

  // В auth/create-слотах высоту и центровку уже даёт слот лейаута,
  // min-h-svh там переполняет вьюпорт.
  if (state.kind === "pending") {
    return <AuthGuardPending fullHeight={fullHeight} />;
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

export { AuthGuardContent };
export type { AuthGuardProps };
