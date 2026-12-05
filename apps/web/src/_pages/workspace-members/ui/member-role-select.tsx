"use client";

import { SingleSelect } from "@/shared/ui/single-select";

import {
  ASSIGNABLE_ROLE_ITEMS,
  type AssignableRole,
} from "../model/role-items";

// Сравниваем со списком ролей, а не приводим тип: Base UI может отдать null или строку вне списка.
const isAssignableRole = (value: string | null): value is AssignableRole =>
  ASSIGNABLE_ROLE_ITEMS.some((item) => item.value === value);

type MemberRoleSelectProps = {
  value: AssignableRole;
  memberName: string;
  onValueChange: (role: AssignableRole) => void;
  disabled?: boolean;
};

function MemberRoleSelect(props: MemberRoleSelectProps) {
  const { value, memberName, onValueChange, disabled } = props;

  return (
    <SingleSelect
      options={ASSIGNABLE_ROLE_ITEMS}
      value={value}
      disabled={disabled}
      variant="inline"
      onValueChange={(next) => {
        if (isAssignableRole(next)) onValueChange(next);
      }}
      aria-label={`Роль участника ${memberName}`}
    />
  );
}

export { MemberRoleSelect, type MemberRoleSelectProps };
export type { AssignableRole } from "../model/role-items";
