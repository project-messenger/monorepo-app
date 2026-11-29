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
import type { WorkspaceMember } from "../model/types";
import { MemberIdentity } from "./member-identity";
import { MemberPresenceText } from "./member-presence-text";
import { MemberRoleSelect, type AssignableRole } from "./member-role-select";
import { RemoveMemberButton } from "./remove-member-button";

interface MembersTableProps {
  members: WorkspaceMember[];
  currentUserId: string;
  onRoleChange: (memberId: string, role: AssignableRole) => void;
  onRemove: (memberId: string) => void;
}

function MembersTable({
  members,
  currentUserId,
  onRoleChange,
  onRemove,
}: MembersTableProps) {
  return (
    <Card className="[--card-spacing:0]">
      <Table className="max-md:block">
        <TableHeader className="max-md:hidden">
          <TableRow>
            <TableHead>Имя и почта</TableHead>
            <TableHead>Статус</TableHead>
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

            return (
              <TableRow
                key={member.id}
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
                  <MemberPresenceText presence={member.presence} />
                </TableCell>
                <TableCell className="max-md:p-0 max-md:whitespace-normal">
                  {member.role === "owner" ? (
                    <Typography as="span" className="text-primary">
                      {WORKSPACE_ROLE_LABELS.owner}
                    </Typography>
                  ) : (
                    <MemberRoleSelect
                      value={member.role}
                      memberName={member.name}
                      disabled={isCurrentUser}
                      onValueChange={(role) => onRoleChange(member.id, role)}
                    />
                  )}
                </TableCell>
                <TableCell className="max-md:ml-auto max-md:p-0 max-md:whitespace-normal">
                  {isCurrentUser ? null : (
                    <RemoveMemberButton
                      memberName={member.name}
                      onClick={() => onRemove(member.id)}
                    />
                  )}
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
