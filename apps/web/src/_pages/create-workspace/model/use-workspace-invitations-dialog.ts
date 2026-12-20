"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { IncomingInvitation } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import {
  ApiError,
  getInvitationsControllerFindMineQueryKey,
  getWorkspacesControllerFindMineQueryKey,
  useInvitationsControllerAccept,
  useInvitationsControllerDecline,
  useInvitationsControllerFindMine,
} from "@/shared/api";

type UseWorkspaceInvitationsDialogProps = {
  onAcceptInvitation?: (invitation: IncomingInvitation) => void;
  onDeclineInvitation?: (invitation: IncomingInvitation) => void;
  onOpenChange: (open: boolean) => void;
};

function useWorkspaceInvitationsDialog({
  onAcceptInvitation,
  onDeclineInvitation,
  onOpenChange,
}: UseWorkspaceInvitationsDialogProps) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const invitationsQuery = useInvitationsControllerFindMine();
  const invitations = invitationsQuery.data ?? [];

  function refreshInvitations(invitationId: string) {
    const queryKey = getInvitationsControllerFindMineQueryKey();
    queryClient.setQueryData<IncomingInvitation[]>(queryKey, (current) =>
      current?.filter((invitation) => invitation.id !== invitationId),
    );

    return queryClient.invalidateQueries({ queryKey });
  }

  function handleInvitationError(
    error: unknown,
    invitationId: string,
    fallbackMessage: string,
  ) {
    if (error instanceof ApiError && error.status === 404) {
      void refreshInvitations(invitationId);
      void queryClient.invalidateQueries({
        queryKey: getWorkspacesControllerFindMineQueryKey(),
      });
      toast.error("Приглашение больше не действует.");
      return;
    }

    toast.error(fallbackMessage);
  }

  const acceptInvitation = useInvitationsControllerAccept({
    mutation: {
      onSuccess: async (_workspace, { invitationId }) => {
        await Promise.all([
          refreshInvitations(invitationId),
          queryClient.invalidateQueries({
            queryKey: getWorkspacesControllerFindMineQueryKey(),
          }),
        ]);
      },
    },
  });
  const declineInvitation = useInvitationsControllerDecline({
    mutation: {
      onSuccess: (_result, { invitationId }) =>
        refreshInvitations(invitationId),
    },
  });

  async function handleAcceptInvitation(invitation: IncomingInvitation) {
    if (onAcceptInvitation) {
      onAcceptInvitation(invitation);
      return;
    }

    try {
      const workspace = await acceptInvitation.mutateAsync({
        invitationId: invitation.id,
      });
      toast.success(`Вы присоединились к пространству «${workspace.name}»`);
      if (invitations.length === 1) onOpenChange(false);
      // После принятия уходим в это пространство, как на схеме путей пользователя
      router.push(ROUTES.workspaceMembers(workspace.id));
    } catch (error) {
      handleInvitationError(
        error,
        invitation.id,
        "Не удалось принять приглашение. Попробуйте ещё раз.",
      );
    }
  }

  async function handleDeclineInvitation(invitation: IncomingInvitation) {
    if (onDeclineInvitation) {
      onDeclineInvitation(invitation);
      return;
    }

    try {
      await declineInvitation.mutateAsync({ invitationId: invitation.id });
      toast.success(`Приглашение в «${invitation.workspace.name}» отклонено`);
      if (invitations.length === 1) onOpenChange(false);
    } catch (error) {
      handleInvitationError(
        error,
        invitation.id,
        "Не удалось отклонить приглашение. Попробуйте ещё раз.",
      );
    }
  }

  return {
    invitations,
    isPending: acceptInvitation.isPending || declineInvitation.isPending,
    handleAcceptInvitation,
    handleDeclineInvitation,
  };
}

export { useWorkspaceInvitationsDialog };
export type { UseWorkspaceInvitationsDialogProps };
