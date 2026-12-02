"use client";

import { useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { ApiError } from "@/shared/api";
import {
  getWorkspacesControllerFindMineQueryKey,
  useInvitationsControllerFindMine,
  useWorkspacesControllerCreate,
} from "@/shared/api";
import {
  createWorkspaceResolver,
  type CreateWorkspaceData,
  type CreateWorkspaceFormValues,
} from "../model/schemas";
import { CreateWorkspaceActions } from "./create-workspace-actions";
import { WorkspaceFormHeading } from "./workspace-form-heading";
import { WorkspaceFormDescription } from "./workspace-form-description";
import { WorkspaceInvitationsNotice } from "./workspace-invitations-notice";
import { WorkspaceNameField } from "./workspace-name-field";
import { WorkspaceOwnerRole } from "./workspace-owner-role";
import { WorkspaceSetupSteps } from "./workspace-setup-steps";

export function CreateWorkspaceForm() {
  const queryClient = useQueryClient();
  const createWorkspace = useWorkspacesControllerCreate();
  const { data: invitations } = useInvitationsControllerFindMine();
  const {
    formState: { errors, isSubmitting },
    handleSubmit,
    register,
  } = useForm<CreateWorkspaceFormValues, unknown, CreateWorkspaceData>({
    defaultValues: { name: "" },
    mode: "onChange",
    resolver: createWorkspaceResolver,
  });

  async function onSubmit(values: CreateWorkspaceData) {
    try {
      const workspace = await createWorkspace.mutateAsync({ data: values });
      void queryClient.invalidateQueries({
        queryKey: getWorkspacesControllerFindMineQueryKey(),
      });
      toast.success(`Пространство «${workspace.name}» создано`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        toast.error("Войдите в аккаунт, чтобы создать пространство.");
        return;
      }

      toast.error("Не удалось создать пространство. Попробуйте ещё раз.");
    }
  }

  return (
    <form
      className="mx-auto flex min-h-[calc(100svh-3rem)] w-full max-w-[35rem] flex-col gap-10 py-12"
      onSubmit={handleSubmit(onSubmit)}
    >
      <WorkspaceSetupSteps />
      <section className="flex flex-col gap-4">
        <WorkspaceFormHeading />
        {invitations && invitations.length > 0 && (
          <WorkspaceInvitationsNotice invitations={invitations} />
        )}
        <WorkspaceFormDescription />
      </section>
      <WorkspaceNameField error={errors.name} register={register("name")} />
      <WorkspaceOwnerRole />
      <CreateWorkspaceActions
        isCreateDisabled={!!errors.name}
        isCreating={isSubmitting}
      />
    </form>
  );
}
