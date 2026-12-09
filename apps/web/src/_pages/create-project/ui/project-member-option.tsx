"use client";

import type { ProjectRole, WorkspaceMember } from "@/shared/api";
import { Checkbox } from "@/shared/ui/checkbox";
import { SingleSelect } from "@/shared/ui/single-select";
import { Typography } from "@/shared/ui/typography";

import { isProjectRole, PROJECT_ROLE_ITEMS } from "../model/project-roles";

type ProjectMemberOptionProps = {
  member: WorkspaceMember;
  role: ProjectRole;
  checked: boolean;
  onToggle: () => void;
  onRoleChange: (role: ProjectRole) => void;
};

/** Строка участника в списке выбора при создании проекта. */
function ProjectMemberOption(props: ProjectMemberOptionProps) {
  const { member, role, checked, onToggle, onRoleChange } = props;
  const identityId = `project-member-${member.userId}`;

  return (
    <div className="flex items-center gap-3 rounded-lg px-2 py-2">
      {/* Base UI отдаёт новое состояние, но список ведёт форма: строка только переключает участника. */}
      <Checkbox
        checked={checked}
        onCheckedChange={() => onToggle()}
        aria-labelledby={identityId}
      />
      <div className="flex min-w-0 flex-1 flex-col" id={identityId}>
        <Typography as="span" className="truncate">
          {member.name}
        </Typography>
        <Typography
          as="span"
          variant="caption"
          className="truncate text-muted-foreground"
        >
          {member.email}
        </Typography>
      </div>
      <SingleSelect
        options={PROJECT_ROLE_ITEMS}
        value={role}
        variant="inline"
        disabled={!checked}
        onValueChange={(next) => {
          if (isProjectRole(next)) onRoleChange(next);
        }}
        aria-label={`Роль участника ${member.name}`}
      />
    </div>
  );
}

export { ProjectMemberOption, type ProjectMemberOptionProps };
