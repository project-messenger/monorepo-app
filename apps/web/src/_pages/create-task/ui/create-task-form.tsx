"use client";

import { Alert, AlertDescription } from "@/shared/ui/alert";

import { useCreateTaskForm } from "../model/use-create-task-form";
import { TaskMainCard } from "./task-main-card";
import { TaskParamsCard } from "./task-params-card";

export type CreateTaskFormProps = Parameters<typeof useCreateTaskForm>[0];

export function CreateTaskForm(props: CreateTaskFormProps) {
  const model = useCreateTaskForm(props);
  const formErrorMessage = model.formError?.message;
  return (
    <div className="mt-7 flex flex-col gap-4">
      {formErrorMessage !== undefined && (
        <Alert variant="destructive">
          <AlertDescription>{formErrorMessage}</AlertDescription>
        </Alert>
      )}
      <form
        onSubmit={model.onSubmit}
        noValidate
        className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_23.125rem]"
      >
        <TaskMainCard
          titleField={model.titleField}
          descriptionField={model.descriptionField}
          checklistField={model.checklistField}
          actions={model.actions}
        />
        <TaskParamsCard
          assigneeField={model.assigneeField}
          statusField={model.statusField}
          priorityField={model.priorityField}
          dueDateField={model.dueDateField}
          authorField={model.authorField}
        />
      </form>
    </div>
  );
}
