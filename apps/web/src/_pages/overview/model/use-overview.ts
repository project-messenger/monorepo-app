"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import { handleExpiredSession } from "@/features/auth";
import { ApiError, useSession } from "@/shared/api";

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

  useEffect(() => {
    if (session.data === null || unauthorized) {
      void handleExpiredSession(client, router);
    }
  }, [session.data, unauthorized, client, router]);

  return { session, workspaces, ...invitationState, unauthorized };
}

export { useOverview };
