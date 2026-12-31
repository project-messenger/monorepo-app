import type { ComponentProps } from "react";

import { TaskAssigneeField } from "./task-assignee-field";
import { TaskAuthorField } from "./task-author-field";
import { TaskBlockingNotice } from "./task-blocking-notice";
import { TaskDueDateField } from "./task-due-date-field";
import { TaskSelectField } from "./task-select-field";

export type TaskParamsCardProps = {
  assigneeField: ComponentProps<typeof TaskAssigneeField>;
  statusField: ComponentProps<typeof TaskSelectField>;
  priorityField: ComponentProps<typeof TaskSelectField>;
  dueDateField: ComponentProps<typeof TaskDueDateField>;
  authorField: ComponentProps<typeof TaskAuthorField>;
};

export function TaskParamsCard(props: TaskParamsCardProps) {
  const {
    assigneeField,
    authorField,
    dueDateField,
    priorityField,
    statusField,
  } = props;
  return (
    <div className="flex flex-col gap-7 rounded-xl bg-card p-6">
      <TaskAssigneeField {...assigneeField} />
      <TaskSelectField {...statusField} />
      <TaskSelectField {...priorityField} />
      <TaskDueDateField {...dueDateField} />
      <TaskAuthorField {...authorField} />
      <TaskBlockingNotice />
    </div>
  );
}
