import type { ProjectMember, TaskStatus } from "@/shared/api";
import type { SingleSelectOption } from "@/shared/ui/single-select";

import { NO_ASSIGNEE_LABEL, NO_ASSIGNEE_VALUE } from "../config/create-task";

export function statusSelectOptions(
  statuses: readonly TaskStatus[],
): SingleSelectOption[] {
  return statuses.map((status) => ({ value: status.id, label: status.name }));
}

export function assigneeSelectOptions(
  members: readonly ProjectMember[],
): SingleSelectOption[] {
  return [
    { value: NO_ASSIGNEE_VALUE, label: NO_ASSIGNEE_LABEL },
    ...members.map((member) => ({ value: member.userId, label: member.name })),
  ];
}
