"use client";

import { ArrowRight } from "lucide-react";
import { FormProvider } from "react-hook-form";

import type { WorkspaceMember } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";

import {
  CANCEL_PROJECT_LABEL,
  SUBMIT_PROJECT_LABEL,
  SUBMIT_PROJECT_PENDING_LABEL,
} from "../model/create-project-form";
import { useCreateProjectForm } from "../model/use-create-project-form";
import { ProjectDescriptionField } from "./project-description-field";
import { ProjectKeyField } from "./project-key-field";
import { ProjectMembersPicker } from "./project-members-picker";
import { ProjectNameField } from "./project-name-field";

type CreateProjectFormProps = {
  workspaceId: string;
  canCreate: boolean;
  isUserUnknown: boolean;
  onRetrySession: () => void;
  /** Повторить загрузку участников после ошибки. */
  onRetryMembers: () => void;
  members: WorkspaceMember[];
  membersLoading?: boolean;
  membersError?: boolean;
};

function CreateProjectForm(props: CreateProjectFormProps) {
  const {
    workspaceId,
    canCreate,
    isUserUnknown,
    onRetrySession,
    onRetryMembers,
    members,
    membersLoading,
    membersError,
  } = props;
  const { form, onSubmit, onCancel, canSubmit, isPending } =
    useCreateProjectForm(workspaceId, canCreate);

  const keyRegister = form.register("key");
  const nameRegister = form.register("name");
  const descriptionRegister = form.register("description");
  const keyError = form.formState.errors.key;
  const nameError = form.formState.errors.name;
  const descriptionError = form.formState.errors.description;
  const membersValue = form.watch("members");
  // Ошибка массива участников (лимит, общая проверка) приходит как сообщение верхнего уровня.
  const membersErrorField = form.formState.errors.members?.root ?? undefined;
  const showSubmitIcon = !isPending;

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
        <div className="flex flex-col gap-6 rounded-lg border border-border bg-card p-8">
          <ProjectNameField register={nameRegister} error={nameError} />
          <ProjectKeyField register={keyRegister} error={keyError} />
          <ProjectDescriptionField
            register={descriptionRegister}
            error={descriptionError}
          />
          <ProjectMembersPicker
            members={members}
            value={membersValue}
            onChange={(next) =>
              form.setValue("members", next, { shouldValidate: false })
            }
            isLoading={membersLoading}
            membersError={membersError}
            isUserUnknown={isUserUnknown}
            onRetrySession={onRetrySession}
            onRetryMembers={onRetryMembers}
            error={membersErrorField}
          />
          <div className="flex items-center gap-6 pt-4">
            <Button type="submit" size="app-lg" disabled={!canSubmit}>
              {isPending && (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              )}
              {isPending ? SUBMIT_PROJECT_PENDING_LABEL : SUBMIT_PROJECT_LABEL}
              {showSubmitIcon && (
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              )}
            </Button>
            <Button
              type="button"
              variant="link"
              size="default"
              onClick={onCancel}
              disabled={isPending}
            >
              {CANCEL_PROJECT_LABEL}
            </Button>
          </div>
        </div>
      </form>
    </FormProvider>
  );
}

export { CreateProjectForm };
export type { CreateProjectFormProps };
