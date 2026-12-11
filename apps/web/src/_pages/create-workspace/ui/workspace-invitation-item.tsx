import type { IncomingInvitation } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import { invitationRoleLabels } from "../config/workspace-invitations";

type WorkspaceInvitationItemProps = {
  invitation: IncomingInvitation;
  isPending: boolean;
  onAccept: (invitation: IncomingInvitation) => void;
  onDecline: (invitation: IncomingInvitation) => void;
};

function WorkspaceInvitationItem({
  invitation,
  isPending,
  onAccept,
  onDecline,
}: WorkspaceInvitationItemProps) {
  return (
    <li className="grid gap-4 rounded-lg bg-muted p-4 sm:grid-cols-[minmax(0,1fr)_10.5rem_10.5rem] sm:items-center sm:p-6">
      <div className="min-w-0">
        <Typography
          as="h3"
          variant="heading-subsection"
          className="wrap-break-word"
        >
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
        onClick={() => void onDecline(invitation)}
        size="app-lg"
        variant="secondary"
      >
        Отклонить
      </Button>
      <Button
        className="w-full"
        disabled={isPending}
        onClick={() => void onAccept(invitation)}
        size="app-lg"
      >
        Принять
      </Button>
    </li>
  );
}

export { WorkspaceInvitationItem };
export type { WorkspaceInvitationItemProps };
