"use client";

import type { IncomingInvitation } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Typography } from "@/shared/ui/typography";

import { WorkspaceInvitationItem } from "./workspace-invitation-item";
import { useWorkspaceInvitationsDialog } from "../model/use-workspace-invitations-dialog";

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
          <WorkspaceInvitationItem
            key={invitation.id}
            invitation={invitation}
            isPending={isPending}
            onAccept={handleAcceptInvitation}
            onDecline={handleDeclineInvitation}
          />
        ))}
      </ul>
      <Typography as="p" variant="body-small" className="text-muted-foreground">
        Можно создать своё пространство и принять приглашения позже.
      </Typography>
    </DialogContent>
  );
}
