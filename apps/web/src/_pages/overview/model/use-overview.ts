"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import { handleExpiredSession, loginRedirectTarget } from "@/features/auth";
import { ApiError, useSession } from "@/shared/api";

import { useOverviewInvitations } from "./use-overview-invitations";
import { useOverviewWorkspaces } from "./use-overview-workspaces";

function useOverview() {
  const router = useRouter();
  const pathname = usePathname();
  const client = useQueryClient();
  const session = useSession();
  const workspaces = useOverviewWorkspaces(!!session.data);
  const invitationState = useOverviewInvitations(!!session.data);
  const { invitations, accept, decline } = invitationState;
  // 401 учитываем только пока сессия ещё есть: поздний 401 от незавершённой
  // мутации после явного выхода не должен вести на /login с returnTo.
  const unauthorized =
    session.data != null &&
    [workspaces.error, invitations.error, accept.error, decline.error].some(
      (error) => error instanceof ApiError && error.status === 401,
    );

  useEffect(() => {
    if (session.data === null || unauthorized) {
      // После явного выхода ведём на чистый /login,
      // иначе на /login?returnTo=<текущий путь>.
      void handleExpiredSession(client, router, loginRedirectTarget(pathname));
    }
  }, [session.data, unauthorized, client, router, pathname]);

  return { session, workspaces, ...invitationState, unauthorized };
}

export { useOverview };
