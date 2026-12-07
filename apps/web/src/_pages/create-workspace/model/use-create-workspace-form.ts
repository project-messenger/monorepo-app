"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useForm } from "react-hook-form";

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
} from "./schemas";

function useCreateWorkspaceForm() {
  const queryClient = useQueryClient();
  const createWorkspace = useWorkspacesControllerCreate();
  const invitationsQuery = useInvitationsControllerFindMine();
  const invitations = invitationsQuery.data;
  const {
    formState: { errors, isSubmitting },
    handleSubmit,
    register,
    reset,
  } = useForm<CreateWorkspaceFormValues, unknown, CreateWorkspaceData>({
    defaultValues: { name: "" },
    mode: "onChange",
    resolver: createWorkspaceResolver,
  });

  async function onSubmit(values: CreateWorkspaceData) {
    try {
      const workspace = await createWorkspace.mutateAsync({ data: values });
      reset();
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

  return {
    handleFormSubmit: handleSubmit(onSubmit),
    registerName: register("name"),
    nameError: errors.name,
    isCreateDisabled: !!errors.name,
    isCreating: isSubmitting,
    invitationsForNotice: invitations?.length ? invitations : undefined,
    showInvitationsError: invitationsQuery.isError && invitations === undefined,
    isInvitationsRetrying: invitationsQuery.isFetching,
    retryInvitations: () => void invitationsQuery.refetch(),
  };
}

export { useCreateWorkspaceForm };
