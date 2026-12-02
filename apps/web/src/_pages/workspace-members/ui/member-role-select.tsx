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

interface MemberRoleSelectProps {
  value: AssignableRole;
  memberName: string;
  onValueChange: (role: AssignableRole) => void;
  disabled?: boolean;
}

function MemberRoleSelect({
  value,
  memberName,
  onValueChange,
  disabled,
}: MemberRoleSelectProps) {
  return (
    <Select
      items={ASSIGNABLE_ROLE_ITEMS}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onValueChange(next as AssignableRole)}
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
