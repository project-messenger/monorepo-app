"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { useController, useForm } from "react-hook-form";
import type { Control } from "react-hook-form";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  DEFAULT_TASK_PRIORITY,
  TASK_PRIORITY_OPTIONS,
  invalidateProjectTasks,
} from "@/entities/task";
import {
  useTasksControllerCreate,
  type ProjectMember,
  type Task,
  type TaskStatus,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import type { SingleSelectOption } from "@/shared/ui/single-select";

import {
  DUE_DATE_INPUT_ID,
  ASSIGNEE_LABEL,
  ASSIGNEE_SELECT_ID,
  MEMBERS_LOAD_ERROR_TEXT,
  MEMBERS_LOADING_TEXT,
  NO_ASSIGNEE_VALUE,
  PRIORITY_LABEL,
  PRIORITY_SELECT_ID,
  STATUS_LABEL,
  STATUS_SELECT_ID,
} from "../config/create-task";
import {
  buildCreateTaskData,
  createTaskResolver,
  type CreateTaskData,
  type CreateTaskFormValues,
} from "./create-task-schema";
import {
  parseTaskServerFieldErrors,
  taskCreateFormErrorMessage,
  taskCreatedToastMessage,
} from "./error-messages";
import { assigneeSelectOptions, statusSelectOptions } from "./task-options";
import { useTaskChecklist } from "./use-task-checklist";

const PRIORITY_SELECT_OPTIONS: readonly SingleSelectOption[] =
  TASK_PRIORITY_OPTIONS.map((option) => ({
    value: option.value,
    label: option.label,
  }));

export function useCreateTaskForm(params: {
  workspaceId: string;
  projectId: string;
  initialStatusId: string;
  authorName: string;
  members: readonly ProjectMember[];
  statuses: readonly TaskStatus[];
  membersIsPending: boolean;
  membersIsError: boolean;
  onRetryMembers: () => void;
}) {
  const form = useForm<CreateTaskFormValues, unknown, CreateTaskData>({
    resolver: createTaskResolver,
    defaultValues: {
      title: "",
      description: "",
      statusId: params.initialStatusId,
      assigneeId: NO_ASSIGNEE_VALUE,
      priority: DEFAULT_TASK_PRIORITY,
      dueDate: "",
      checklist: [],
    },
  });
  const createMutation = useTasksControllerCreate();
  const queryClient = useQueryClient();
  const router = useRouter();
  const submittingRef = useRef(false);
  const [formErrorMessage, setFormErrorMessage] = useState<string | null>(null);
  const [checklistServerMessage, setChecklistServerMessage] = useState<
    string | null
  >(null);
  const assigneeController = useController({
    name: "assigneeId",
    control: form.control,
  });
  const statusController = useController({
    name: "statusId",
    control: form.control,
  });
  const priorityController = useController({
    name: "priority",
    control: form.control,
  });
  const isSubmitDisabled =
    form.formState.isSubmitting ||
    createMutation.isPending ||
    createMutation.isSuccess;

  function handleChecklistChange(): void {
    setChecklistServerMessage(null);
  }

  const checklistResult = useTaskChecklist({
    control: form.control as Control<CreateTaskFormValues>,
    setValue: form.setValue,
    disabled: isSubmitDisabled,
    onChecklistChange: handleChecklistChange,
  });

  const statusOptions = statusSelectOptions(params.statuses);
  const assigneeOptions = assigneeSelectOptions(params.members);
  let assigneeStatusText: string | null = null;
  if (params.membersIsPending) {
    assigneeStatusText = MEMBERS_LOADING_TEXT;
  } else if (params.membersIsError) {
    assigneeStatusText = MEMBERS_LOAD_ERROR_TEXT;
  }
  const assigneeDisabled =
    isSubmitDisabled || params.membersIsPending || params.membersIsError;
  const assigneeRetryVisible =
    params.membersIsError && !params.membersIsPending;
  const checklistServerError =
    checklistServerMessage !== null
      ? { message: checklistServerMessage }
      : undefined;

  async function submitTask(data: CreateTaskData): Promise<void> {
    if (submittingRef.current || createMutation.isPending) {
      return;
    }
    submittingRef.current = true;
    setFormErrorMessage(null);
    setChecklistServerMessage(null);
    let createdTask: Task | null = null;
    try {
      const body = buildCreateTaskData(data);
      createdTask = await createMutation.mutateAsync({
        id: params.workspaceId,
        projectId: params.projectId,
        data: body,
      });
    } catch (error) {
      submittingRef.current = false;
      const parsed = parseTaskServerFieldErrors(error);
      if (parsed !== null) {
        for (const item of parsed.fields) {
          form.setError(item.field, { type: "server", message: item.message });
        }
        if (parsed.checklistMessage !== null) {
          setChecklistServerMessage(parsed.checklistMessage);
        }
      }
      setFormErrorMessage(taskCreateFormErrorMessage(error));
      return;
    }
    if (createdTask === null) {
      return;
    }
    await invalidateProjectTasks(
      queryClient,
      params.workspaceId,
      params.projectId,
    );
    toast.success(taskCreatedToastMessage(createdTask.key));
    router.replace(
      `${ROUTES.workspaceProjectTasks(params.workspaceId, params.projectId)}?created=${encodeURIComponent(createdTask.id)}`,
    );
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (submittingRef.current || isSubmitDisabled) return;
    const date = event.currentTarget.elements.namedItem(DUE_DATE_INPUT_ID);
    if (date instanceof HTMLInputElement && date.validity.badInput) {
      form.setError(
        "dueDate",
        { type: "badInput", message: "Введите дату полностью" },
        { shouldFocus: true },
      );
      return;
    }
    if (!checklistResult.commitDraft()) return;
    void form.handleSubmit(submitTask)(event);
  }

  function handleCancel(): void {
    router.replace(
      ROUTES.workspaceProjectTasks(params.workspaceId, params.projectId),
    );
  }

  return {
    onSubmit: handleFormSubmit,
    formError:
      formErrorMessage !== null ? { message: formErrorMessage } : undefined,
    titleField: {
      error: form.formState.errors.title,
      register: form.register("title"),
      disabled: isSubmitDisabled,
    },
    descriptionField: {
      error: form.formState.errors.description,
      register: form.register("description"),
      disabled: isSubmitDisabled,
    },
    dueDateField: {
      error: form.formState.errors.dueDate,
      register: form.register("dueDate"),
      disabled: isSubmitDisabled,
    },
    checklistField: { ...checklistResult, serverError: checklistServerError },
    actions: {
      isSubmitDisabled,
      isCancelDisabled: isSubmitDisabled,
      onCancel: handleCancel,
    },
    authorField: { authorName: params.authorName },
    assigneeField: {
      id: ASSIGNEE_SELECT_ID,
      label: ASSIGNEE_LABEL,
      options: assigneeOptions,
      value: assigneeController.field.value,
      onValueChange: assigneeController.field.onChange,
      onBlur: assigneeController.field.onBlur,
      error: assigneeController.fieldState.error,
      disabled: assigneeDisabled,
      statusText: assigneeStatusText,
      retryVisible: assigneeRetryVisible,
      onRetry: params.onRetryMembers,
    },
    statusField: {
      id: STATUS_SELECT_ID,
      label: STATUS_LABEL,
      options: statusOptions,
      value: statusController.field.value,
      onValueChange: statusController.field.onChange,
      onBlur: statusController.field.onBlur,
      error: statusController.fieldState.error,
      disabled: isSubmitDisabled,
    },
    priorityField: {
      id: PRIORITY_SELECT_ID,
      label: PRIORITY_LABEL,
      options: PRIORITY_SELECT_OPTIONS,
      value: priorityController.field.value,
      onValueChange: priorityController.field.onChange,
      onBlur: priorityController.field.onBlur,
      error: priorityController.fieldState.error,
      disabled: isSubmitDisabled,
    },
  };
}
