"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import { useLogout } from "@/features/auth";
import {
  ApiError,
  getInvitationsControllerFindMineQueryKey,
  getWorkspacesControllerFindMineQueryKey,
  sessionQueryKey,
  useInvitationsControllerAccept,
  useInvitationsControllerDecline,
  useInvitationsControllerFindMine,
  useSession,
  useWorkspacesControllerFindMine,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

function useOverview() {
  const router = useRouter();
  const client = useQueryClient();
  const session = useSession();
  const [notice, setNotice] = useState("");
  const workspaces = useWorkspacesControllerFindMine({
    query: { enabled: !!session.data, retry: false },
  });
  const invitations = useInvitationsControllerFindMine({
    query: { enabled: !!session.data, retry: false },
  });
  const logout = useLogout();

  async function refresh() {
    await Promise.all([
      client.invalidateQueries({
        queryKey: getInvitationsControllerFindMineQueryKey(),
      }),
      client.invalidateQueries({
        queryKey: getWorkspacesControllerFindMineQueryKey(),
      }),
    ]);
  }

  const accept = useInvitationsControllerAccept({
    mutation: {
      onSuccess: async () => {
        // TODO(KAN-68): согласовать переход в принятое пространство на созвоне.
        setNotice(
          "Приглашение принято. Пространство добавлено в меню «Пространства».",
        );
        await refresh();
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 404) void refresh();
      },
    },
  });
  const decline = useInvitationsControllerDecline({
    mutation: {
      onSuccess: async () => {
        setNotice("Приглашение отклонено.");
        await refresh();
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 404) void refresh();
      },
    },
  });

  const errors = [
    workspaces.error,
    invitations.error,
    accept.error,
    decline.error,
    logout.error,
  ];
  const unauthorized = errors.some(
    (error) => error instanceof ApiError && error.status === 401,
  );
  useEffect(() => {
    if (session.data === null || unauthorized) {
      client.removeQueries({
        predicate: (query) => query.queryKey[0] !== sessionQueryKey[0],
      });
      client.setQueryData(sessionQueryKey, null);
      router.replace(ROUTES.LOGIN);
    }
  }, [session.data, unauthorized, client, router]);

  function respond(invitationId: string, action: "accept" | "decline") {
    setNotice("");
    accept.reset();
    decline.reset();
    if (action === "accept") accept.mutate({ invitationId });
    else decline.mutate({ invitationId });
  }

  return {
    session,
    workspaces,
    invitations,
    accept,
    decline,
    logout,
    notice,
    respond,
    unauthorized,
  };
}

export { useOverview };
