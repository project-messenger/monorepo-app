"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { IncomingInvitation } from "@/shared/api";
import {
  getInvitationsControllerFindMineQueryKey,
  useInvitationsControllerAccept,
  useInvitationsControllerDecline,
} from "@/shared/api";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";
import { invitationRoleLabels } from "../config/workspace-invitations";

export function WorkspaceInvitationsDialog({
  invitations,
  onAcceptInvitation,
  onDeclineInvitation,
  onOpenChange,
}: {
  invitations: IncomingInvitation[];
  onAcceptInvitation?: (invitation: IncomingInvitation) => void;
  onDeclineInvitation?: (invitation: IncomingInvitation) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  function refreshInvitations(invitationId: string) {
    const queryKey = getInvitationsControllerFindMineQueryKey();
    queryClient.setQueryData<IncomingInvitation[]>(queryKey, (current) =>
      current?.filter((invitation) => invitation.id !== invitationId),
    );

    return queryClient.invalidateQueries({ queryKey });
  }

  const acceptInvitation = useInvitationsControllerAccept({
    mutation: {
      onSuccess: (_workspace, { invitationId }) =>
        refreshInvitations(invitationId),
    },
  });
  const declineInvitation = useInvitationsControllerDecline({
    mutation: {
      onSuccess: (_result, { invitationId }) =>
        refreshInvitations(invitationId),
    },
  });
  const isPending = acceptInvitation.isPending || declineInvitation.isPending;

  async function handleAccept(invitation: IncomingInvitation) {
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
    } catch {
      toast.error("Не удалось принять приглашение. Попробуйте ещё раз.");
    }
  }

  async function handleDecline(invitation: IncomingInvitation) {
    if (onDeclineInvitation) {
      onDeclineInvitation(invitation);
      return;
    }

    try {
      await declineInvitation.mutateAsync({ invitationId: invitation.id });
      toast.success(`Приглашение в «${invitation.workspace.name}» отклонено`);
      if (invitations.length === 1) onOpenChange(false);
    } catch {
      toast.error("Не удалось отклонить приглашение. Попробуйте ещё раз.");
    }
  }

  return (
    <DialogContent
      className="gap-8 p-6 sm:max-w-[46rem] sm:p-9"
      showCloseButton={false}
    >
      <DialogHeader className="gap-4">
        <div className="flex items-center justify-between gap-4">
          <DialogTitle>Приглашения в пространства</DialogTitle>
          <DialogClose
            render={
              <Button className="shrink-0" size="default" variant="link" />
            }
          >
            Закрыть
          </DialogClose>
        </div>
        <DialogDescription>
          Выберите пространство, чтобы присоединиться и начать работу.
        </DialogDescription>
      </DialogHeader>
      <ul className="flex max-h-[50svh] flex-col gap-3 overflow-y-auto">
        {invitations.map((invitation) => (
          <li
            className="grid gap-4 rounded-lg bg-muted p-4 sm:grid-cols-[minmax(0,1fr)_10.5rem_10.5rem] sm:items-center sm:p-6"
            key={invitation.id}
          >
            <div className="min-w-0">
              <Typography as="h3" variant="heading-subsection">
                {invitation.workspace.name}
              </Typography>
              <Typography
                as="p"
                variant="body-small"
                className="mt-2 text-muted-foreground"
              >
                Ваша роль: {invitationRoleLabels[invitation.role]}
              </Typography>
            </div>
            <Button
              className="w-full"
              disabled={isPending}
              onClick={() => void handleDecline(invitation)}
              size="app-lg"
              variant="secondary"
            >
              Отклонить
            </Button>
            <Button
              className="w-full"
              disabled={isPending}
              onClick={() => void handleAccept(invitation)}
              size="app-lg"
            >
              Принять
            </Button>
          </li>
        ))}
      </ul>
      <Typography as="p" variant="body-small" className="text-muted-foreground">
        Можно создать своё пространство и принять приглашения позже.
      </Typography>
    </DialogContent>
  );
}
