import { TableCell, TableRow } from "@/shared/ui/table";
import { Typography } from "@/shared/ui/typography";

import type { MemberRowAccess } from "../model/member-row-access";
import { WORKSPACE_ROLE_LABELS } from "../model/labels";
import type { WorkspaceMember } from "../model/types";
import { MemberIdentity } from "./member-identity";
import { MemberRoleSelect, type AssignableRole } from "./member-role-select";
import { RemoveMemberButton } from "./remove-member-button";

type MemberRowProps = {
  member: WorkspaceMember;
  /** Права строки из member-row-access: компонент сам права не считает. */
  access: MemberRowAccess;
  isPending?: boolean;
  onChangeRole: (member: WorkspaceMember, role: AssignableRole) => void;
  onRemove: (member: WorkspaceMember) => void;
};

/** Одна строка таблицы участников: разметка без вычислений прав. */
function MemberRow(props: MemberRowProps) {
  const { member, access, isPending = false, onChangeRole, onRemove } = props;
  const selectedRole = access.hasRoleSelect ? access.assignableRole : null;
  const roleLabelClassName =
    member.role === "owner" ? "text-primary" : undefined;
  const showsRoleSelect = selectedRole !== null;

  return (
    <TableRow className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1 max-md:p-4">
      <TableCell className="max-md:w-full max-md:p-0 max-md:whitespace-normal">
        <MemberIdentity
          name={member.name}
          email={member.email}
          isCurrentUser={access.isCurrentUser}
        />
      </TableCell>
      <TableCell className="max-md:p-0 max-md:whitespace-normal">
        {showsRoleSelect ? (
          <MemberRoleSelect
            value={selectedRole}
            memberName={member.name}
            disabled={isPending}
            onValueChange={(role) => onChangeRole(member, role)}
          />
        ) : (
          <Typography as="span" className={roleLabelClassName}>
            {WORKSPACE_ROLE_LABELS[member.role]}
          </Typography>
        )}
      </TableCell>
      <TableCell className="max-md:ml-auto max-md:p-0 max-md:whitespace-normal">
        {access.canRemove && (
          <RemoveMemberButton
            memberName={member.name}
            disabled={isPending}
            onClick={() => onRemove(member)}
          />
        )}
      </TableCell>
    </TableRow>
  );
}

export { MemberRow };
export type { MemberRowProps };
