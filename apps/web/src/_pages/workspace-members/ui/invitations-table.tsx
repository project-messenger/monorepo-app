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

import { formatInvitationExpiry } from "../lib/format-invitation-expiry";
import { INVITATION_STATUS_LABELS } from "../model/invitation-status";
import type { WorkspaceInvitation } from "../model/types";
import { RevokeInvitationButton } from "./revoke-invitation-button";

interface InvitationsTableProps {
  invitations: WorkspaceInvitation[];
  onRevoke: (invitationId: string) => void;
}

function invitationDetails(invitation: WorkspaceInvitation) {
  const label = INVITATION_STATUS_LABELS[invitation.status];

  return invitation.status === "pending"
    ? `${label} · ${formatInvitationExpiry(invitation.expiresAt)}`
    : label;
}

function InvitationsTable({ invitations, onRevoke }: InvitationsTableProps) {
  return (
    <Card className="[--card-spacing:0]">
      <Table className="max-md:block">
        <TableHeader className="max-md:hidden">
          <TableRow>
            <TableHead>Почта</TableHead>
            <TableHead>Статус</TableHead>
            <TableHead>
              <span className="sr-only">Действия</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="max-md:block">
          {invitations.map((invitation) => (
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
                <Typography
                  as="span"
                  className="text-muted-foreground tabular-nums"
                >
                  {invitationDetails(invitation)}
                </Typography>
              </TableCell>
              <TableCell className="max-md:ml-auto max-md:p-0 max-md:whitespace-normal">
                <RevokeInvitationButton
                  email={invitation.email}
                  onClick={() => onRevoke(invitation.id)}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

export { InvitationsTable };
export type { InvitationsTableProps };
