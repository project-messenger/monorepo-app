"use client";

import { Card } from "@/shared/ui/card";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";

import { getMemberRowAccess } from "../model/member-row-access";
import type { WorkspaceMember, WorkspaceRole } from "../model/types";
import { MemberRow } from "./member-row";
import type { AssignableRole } from "./member-role-select";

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
            const isPending = member.userId === pendingUserId;
            const access = getMemberRowAccess({
              member,
              currentUserId,
              currentUserRole,
            });

            return (
              <MemberRow
                key={member.userId}
                member={member}
                access={access}
                isPending={isPending}
                onChangeRole={onChangeRole}
                onRemove={onRemove}
              />
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

export { MembersTable };
export type { MembersTableProps };
