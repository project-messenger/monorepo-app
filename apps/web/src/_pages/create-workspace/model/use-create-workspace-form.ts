"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";

import { handleExpiredSession } from "@/features/auth";
import { ApiError } from "@/shared/api";
import {
  getWorkspacesControllerFindMineQueryKey,
  useInvitationsControllerFindMine,
  useWorkspacesControllerCreate,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

import {
  createWorkspaceResolver,
  type CreateWorkspaceData,
  type CreateWorkspaceFormValues,
} from "./schemas";

function useCreateWorkspaceForm() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const createWorkspace = useWorkspacesControllerCreate();
  const invitationsQuery = useInvitationsControllerFindMine();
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
      router.push(ROUTES.workspaceMembers(workspace.id));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        toast.error("Войдите в аккаунт, чтобы создать пространство.");
        handleExpiredSession(queryClient, router);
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
    showInvitationsError:
      invitationsQuery.isError && invitationsQuery.data === undefined,
    isInvitationsRetrying: invitationsQuery.isFetching,
    retryInvitations: () => void invitationsQuery.refetch(),
  };
}

export { useCreateWorkspaceForm };
