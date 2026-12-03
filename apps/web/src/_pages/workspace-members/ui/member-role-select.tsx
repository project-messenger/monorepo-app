"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";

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
    <Select
      items={ASSIGNABLE_ROLE_ITEMS}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (isAssignableRole(next)) onValueChange(next);
      }}
    >
      <SelectTrigger
        variant="inline"
        aria-label={`Роль участника ${memberName}`}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ASSIGNABLE_ROLE_ITEMS.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export { MemberRoleSelect, type MemberRoleSelectProps };
export type { AssignableRole } from "../model/role-items";
