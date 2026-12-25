import type { ComponentProps } from "react";

import { TaskAttachmentsSection } from "./task-attachments-section";
import { TaskChecklistField } from "./task-checklist-field";
import { TaskDescriptionField } from "./task-description-field";
import { TaskFormActions } from "./task-form-actions";
import { TaskTitleField } from "./task-title-field";

export type TaskMainCardProps = {
  titleField: ComponentProps<typeof TaskTitleField>;
  descriptionField: ComponentProps<typeof TaskDescriptionField>;
  checklistField: ComponentProps<typeof TaskChecklistField>;
  actions: ComponentProps<typeof TaskFormActions>;
};

export function TaskMainCard(props: TaskMainCardProps) {
  const { actions, checklistField, descriptionField, titleField } = props;
  return (
    <div className="flex flex-col gap-6 rounded-xl bg-card p-6">
      <TaskTitleField {...titleField} />
      <TaskDescriptionField {...descriptionField} />
      <TaskChecklistField {...checklistField} />
      <TaskAttachmentsSection />
      <TaskFormActions {...actions} />
    </div>
  );
}
