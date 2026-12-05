"use client";

import { Card } from "@/shared/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";
import { Typography } from "@/shared/ui/typography";

import { formatInvitationDate } from "../lib/format-invitation-date";
import { INVITATION_EMAIL_STATUS_LABELS } from "../model/email-status";
import { WORKSPACE_ROLE_LABELS } from "../model/labels";
import type { WorkspaceInvitation } from "../model/types";
import { RevokeInvitationButton } from "./revoke-invitation-button";

type InvitationsTableProps = {
  invitations: WorkspaceInvitation[];
  canRevoke: boolean;
  /** Показывать ли подсказку про форму приглашения в пустом списке. */
  canInvite?: boolean;
  isLoading?: boolean;
  onRevoke: (invitation: WorkspaceInvitation) => void;
  pendingInvitationId?: string | null;
};

function emptyStateText(canInvite: boolean) {
  return canInvite
    ? "Приглашений пока нет — отправьте первое из формы выше."
    : "Приглашений пока нет.";
}

function InvitationsTable(props: InvitationsTableProps) {
  const {
    invitations,
    canRevoke,
    canInvite = false,
    isLoading = false,
    onRevoke,
    pendingInvitationId = null,
  } = props;

  if (isLoading) {
    return (
      <Card>
        <Typography as="p" className="p-6 text-muted-foreground">
          Загружаем приглашения…
        </Typography>
      </Card>
    );
  }

  if (invitations.length === 0) {
    return (
      <Card>
        <Typography as="p" className="p-6 text-muted-foreground">
          {emptyStateText(canInvite)}
        </Typography>
      </Card>
    );
  }

  return (
    <Card className="[--card-spacing:0]">
      <Table className="max-md:block">
        <TableHeader className="max-md:hidden">
          <TableRow>
            <TableHead>Почта</TableHead>
            <TableHead>Роль</TableHead>
            <TableHead>Статус</TableHead>
            <TableHead>Отправлено</TableHead>
            <TableHead>
              <span className="sr-only">Действия</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="max-md:block">
          {invitations.map((invitation) => {
            const isPending = invitation.id === pendingInvitationId;

            return (
              <TableRow
                key={invitation.id}
                className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1 max-md:p-4"
              >
                <TableCell className="max-md:w-full max-md:p-0 max-md:whitespace-normal">
                  <Typography as="span" className="truncate">
                    {invitation.email}
                  </Typography>
                </TableCell>
                <TableCell className="max-md:p-0 max-md:whitespace-normal">
                  <Typography as="span" className="text-muted-foreground">
                    {WORKSPACE_ROLE_LABELS[invitation.role]}
                  </Typography>
                </TableCell>
                <TableCell className="max-md:p-0 max-md:whitespace-normal">
                  <Typography as="span" className="text-muted-foreground">
                    {INVITATION_EMAIL_STATUS_LABELS[invitation.emailStatus]}
                  </Typography>
                </TableCell>
                <TableCell className="max-md:w-full max-md:p-0 max-md:whitespace-normal">
                  <Typography as="span" className="text-muted-foreground">
                    {formatInvitationDate(invitation.createdAt)}
                  </Typography>
                </TableCell>
                <TableCell className="max-md:ml-auto max-md:p-0 max-md:whitespace-normal">
                  {canRevoke ? (
                    <RevokeInvitationButton
                      email={invitation.email}
                      disabled={isPending}
                      onClick={() => onRevoke(invitation)}
                    />
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

export { InvitationsTable };
export type { InvitationsTableProps };
