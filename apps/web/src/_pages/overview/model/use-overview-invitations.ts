import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  ApiError,
  getInvitationsControllerFindMineQueryKey,
  getWorkspacesControllerFindMineQueryKey,
  useInvitationsControllerAccept,
  useInvitationsControllerDecline,
  useInvitationsControllerFindMine,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { INVITATION_ERROR } from "../config/error-messages";

function useOverviewInvitations(enabled: boolean) {
  const client = useQueryClient();
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const invitations = useInvitationsControllerFindMine({
    query: { enabled, retry: false },
  });

  async function refresh() {
    // An initial response may contain the list from before the invitation action.
    await client.cancelQueries({
      queryKey: getWorkspacesControllerFindMineQueryKey(),
    });
    // Keep workspace errors in query state without blocking other invitation actions.
    void client
      .invalidateQueries({
        queryKey: getWorkspacesControllerFindMineQueryKey(),
      })
      .catch(() => undefined);
    await client.invalidateQueries({
      queryKey: getInvitationsControllerFindMineQueryKey(),
    });
  }

  function onError(error: unknown) {
    if (error instanceof ApiError && error.status === 401) return;
    toast.error(INVITATION_ERROR);
    if (error instanceof ApiError && error.status === 404) void refresh();
  }

  const accept = useInvitationsControllerAccept({
    mutation: {
      onSuccess: (workspace) => {
        // Переходим в принятое пространство сразу, как на схеме путей.
        setNotice("Приглашение принято.");
        router.push(ROUTES.workspaceMembers(workspace.id));
        // Обновление списков продолжается в фоне и не задерживает переход.
        void refresh();
      },
      onError,
    },
  });
  const decline = useInvitationsControllerDecline({
    mutation: {
      onSuccess: async () => {
        setNotice("Приглашение отклонено.");
        await refresh();
      },
      onError,
    },
  });

  function respond(invitationId: string, action: "accept" | "decline") {
    setNotice("");
    accept.reset();
    decline.reset();
    if (action === "accept") accept.mutate({ invitationId });
    else decline.mutate({ invitationId });
  }

  return { invitations, accept, decline, notice, respond };
}

export { useOverviewInvitations };
