"use client";

import type { IncomingInvitation } from "@/shared/api";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { invitationRoleLabels } from "../config/workspace-invitations";
import { useWorkspaceInvitationsDialog } from "../model/use-workspace-invitations-dialog";
import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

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
  const { isPending, handleAcceptInvitation, handleDeclineInvitation } =
    useWorkspaceInvitationsDialog({
      invitations,
      onAcceptInvitation,
      onDeclineInvitation,
      onOpenChange,
    });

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
              onClick={() => void handleDeclineInvitation(invitation)}
              size="app-lg"
              variant="secondary"
            >
              Отклонить
            </Button>
            <Button
              className="w-full"
              disabled={isPending}
              onClick={() => void handleAcceptInvitation(invitation)}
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
