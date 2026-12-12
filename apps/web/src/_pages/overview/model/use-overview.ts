"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import { ApiError, sessionQueryKey, useSession } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { useOverviewInvitations } from "./use-overview-invitations";
import { useOverviewWorkspaces } from "./use-overview-workspaces";

function useOverview() {
  const router = useRouter();
  const client = useQueryClient();
  const session = useSession();
  const workspaces = useOverviewWorkspaces(!!session.data);
  const invitationState = useOverviewInvitations(!!session.data);
  const { invitations, accept, decline } = invitationState;
  const unauthorized = [
    workspaces.error,
    invitations.error,
    accept.error,
    decline.error,
  ].some((error) => error instanceof ApiError && error.status === 401);

  // TODO(KAN-68): согласовать общую обработку истёкшей сессии для защищённых страниц.
  // До этого сохраняем очистку приватных данных и gate при 401 любого запроса обзора.
  useEffect(() => {
    if (session.data === null || unauthorized) {
      client.removeQueries({
        predicate: (query) => query.queryKey[0] !== sessionQueryKey[0],
      });
      client.setQueryData(sessionQueryKey, null);
      router.replace(ROUTES.LOGIN);
    }
  }, [session.data, unauthorized, client, router]);

  return { session, workspaces, ...invitationState, unauthorized };
}

export { useOverview };
