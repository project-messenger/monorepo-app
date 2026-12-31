"use client";

import { Suspense } from "react";

import { AuthGuardContent, type AuthGuardProps } from "./auth-guard-content";
import { AuthGuardPending } from "./auth-guard-pending";

/**
 * Ограждение страницы по сессии: `protected` пускает только вошедших (иначе
 * уводит на вход), `guest` — только невошедших (вошедшего уводит в его
 * пространство). До решения о перехвате children не рендерятся — без мигания.
 * useSearchParams внутри требует Suspense, иначе статическая страница
 * (например, /register) не пререндерится.
 */
function AuthGuard(props: AuthGuardProps) {
  return (
    <Suspense fallback={<AuthGuardPending fullHeight={props.fullHeight} />}>
      <AuthGuardContent {...props} />
    </Suspense>
  );
}

export { AuthGuard };
export type { AuthGuardMode } from "../../model/guards/use-auth-guard";
