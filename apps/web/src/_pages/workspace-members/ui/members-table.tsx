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

import { WORKSPACE_ROLE_LABELS } from "../model/labels";
import { canChangeMemberRole, canRemoveMember } from "../model/permissions";
import type { WorkspaceMember, WorkspaceRole } from "../model/types";
import { MemberIdentity } from "./member-identity";
import { MemberRoleSelect, type AssignableRole } from "./member-role-select";
import { RemoveMemberButton } from "./remove-member-button";

type MembersTableProps = {
  members: WorkspaceMember[];
  currentUserId: string;
  currentUserRole?: WorkspaceRole;
  onChangeRole: (member: WorkspaceMember, role: AssignableRole) => void;
  onRemove: (member: WorkspaceMember) => void;
  pendingUserId?: string | null;
};

function MembersTable(props: MembersTableProps) {
  const {
    members,
    currentUserId,
    currentUserRole,
    onChangeRole,
    onRemove,
    pendingUserId = null,
  } = props;

  return (
    <Card className="[--card-spacing:0]">
      <Table className="max-md:block">
        <TableHeader className="max-md:hidden">
          <TableRow>
            <TableHead>Имя и почта</TableHead>
            <TableHead>Роль</TableHead>
            <TableHead>
              <span className="sr-only">Действия</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="max-md:block">
          {members.map((member) => {
            // Себя из списка не удаляют и роль себе не меняют.
            const isCurrentUser = member.userId === currentUserId;
            const isPending = member.userId === pendingUserId;
            const assignableRole = member.role === "owner" ? null : member.role;
            const canEdit =
              !isCurrentUser &&
              currentUserRole !== undefined &&
              canChangeMemberRole(currentUserRole) &&
              assignableRole !== null;
            const canRemove =
              !isCurrentUser &&
              currentUserRole !== undefined &&
              canRemoveMember(currentUserRole, member.role);

            return (
              <TableRow
                key={member.userId}
                className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1 max-md:p-4"
              >
                <TableCell className="max-md:w-full max-md:p-0 max-md:whitespace-normal">
                  <MemberIdentity
                    name={member.name}
                    email={member.email}
                    isCurrentUser={isCurrentUser}
                  />
                </TableCell>
                <TableCell className="max-md:p-0 max-md:whitespace-normal">
                  {canEdit && assignableRole !== null ? (
                    <MemberRoleSelect
                      value={assignableRole}
                      memberName={member.name}
                      disabled={isPending}
                      onValueChange={(role) => onChangeRole(member, role)}
                    />
                  ) : (
                    <Typography
                      as="span"
                      className={
                        member.role === "owner" ? "text-primary" : undefined
                      }
                    >
                      {WORKSPACE_ROLE_LABELS[member.role]}
                    </Typography>
                  )}
                </TableCell>
                <TableCell className="max-md:ml-auto max-md:p-0 max-md:whitespace-normal">
                  {canRemove ? (
                    <RemoveMemberButton
                      memberName={member.name}
                      disabled={isPending}
                      onClick={() => onRemove(member)}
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

export { MembersTable };
export type { MembersTableProps };
