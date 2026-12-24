"use client";

import { GuardPending } from "./guard-pending";

function AuthGuardPending({ fullHeight = false }: { fullHeight?: boolean }) {
  const minHeight = fullHeight ? "full" : "none";
  return <GuardPending minHeight={minHeight} />;
}

export { AuthGuardPending };
