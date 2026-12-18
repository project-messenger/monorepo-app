"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useForm } from "react-hook-form";
import { usePathname, useRouter } from "next/navigation";

import { handleExpiredSession, loginHrefWithReturnTo } from "@/features/auth";
import {
  ApiError,
  getWorkspacesControllerFindMineQueryKey,
  sessionQueryKey,
  useInvitationsControllerFindMine,
  useWorkspacesControllerCreate,
  type User,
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
  const pathname = usePathname();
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
    // Сессия на момент отправки: если за время запроса пользователь вошёл заново,
    // поздний 401 не должен сбрасывать новую сессию.
    const sessionUserIdAtSubmit = queryClient.getQueryData<User | null>(
      sessionQueryKey,
    )?.id;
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
        const currentSessionUserId = queryClient.getQueryData<User | null>(
          sessionQueryKey,
        )?.id;
        // Сессия изменилась, пока запрос был в полёте (например, пользователь
        // вошёл заново): 401 относится к старой сессии — тихо выходим.
        if (currentSessionUserId !== sessionUserIdAtSubmit) return;

        toast.error("Войдите в аккаунт, чтобы создать пространство.");
        // После входа человек вернётся на форму создания пространства.
        await handleExpiredSession(
          queryClient,
          router,
          loginHrefWithReturnTo(pathname),
        );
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
