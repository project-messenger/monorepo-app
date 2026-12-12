"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";

import { useInvitationsControllerFindMine } from "@/shared/api";
import type { IncomingInvitation } from "@/shared/api";
import { Dialog, DialogTrigger } from "@/shared/ui/dialog";
import { getWorkspaceForm } from "../config/workspace-forms";
import { WorkspaceInvitationsDialog } from "./workspace-invitations-dialog";

export function WorkspaceInvitationsNotice({
  onAcceptInvitation,
  onDeclineInvitation,
}: {
  onAcceptInvitation?: (invitation: IncomingInvitation) => void;
  onDeclineInvitation?: (invitation: IncomingInvitation) => void;
}) {
  const { data: invitations } = useInvitationsControllerFindMine();
  const [isOpen, setIsOpen] = useState(false);

  if (!invitations?.length) return null;

  const count = invitations.length;

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <aside
        aria-label="Входящие приглашения"
        className="rounded-md border border-primary/40 bg-secondary px-3 py-2.5 text-secondary-foreground"
      >
        <DialogTrigger
          render={
            <button
              className="flex w-full flex-col items-start text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              type="button"
            />
          }
        >
          <span className="text-label-field font-semibold">
            Вас пригласили в {count} {getWorkspaceForm(count)}
          </span>
          <span className="mt-1 inline-flex items-center gap-1 text-caption text-primary hover:underline">
            Посмотреть приглашения
            <ArrowRight aria-hidden="true" className="size-3" />
          </span>
        </DialogTrigger>
      </aside>
      <WorkspaceInvitationsDialog
        onAcceptInvitation={onAcceptInvitation}
        onDeclineInvitation={onDeclineInvitation}
        onOpenChange={setIsOpen}
      />
    </Dialog>
  );
}
