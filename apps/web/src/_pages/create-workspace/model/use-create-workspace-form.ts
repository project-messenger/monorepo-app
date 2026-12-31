"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";

import { clearSession, getSessionVersion } from "@/features/auth";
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
    // Версия сессии на момент отправки: если за время запроса пользователь
    // вошёл заново (даже тем же пользователем), поздний 401 не должен
    // сбрасывать новую сессию.
    const sessionVersionAtSubmit = getSessionVersion(queryClient);
    const userIdAtSubmit = queryClient.getQueryData<User | null>(
      sessionQueryKey,
    )?.id;
    try {
      const workspace = await createWorkspace.mutateAsync({ data: values });
      // Ответ старой сессии не применяем: форма/тост/переход относятся уже к другой сессии.
      const currentSessionVersion = getSessionVersion(queryClient);
      const currentUserId = queryClient.getQueryData<User | null>(
        sessionQueryKey,
      )?.id;
      if (
        currentSessionVersion !== sessionVersionAtSubmit ||
        currentUserId !== userIdAtSubmit
      ) {
        return;
      }
      reset();
      void queryClient.invalidateQueries({
        queryKey: getWorkspacesControllerFindMineQueryKey(),
      });
      toast.success(`Пространство «${workspace.name}» создано`);
      router.push(ROUTES.workspaceMembers(workspace.id));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        const currentSessionVersion = getSessionVersion(queryClient);
        const currentUserId = queryClient.getQueryData<User | null>(
          sessionQueryKey,
        )?.id;
        // Версия ловит выход/повторный вход в этой вкладке (включая того же
        // пользователя), userId — замену кэшированного пользователя сессии
        // без увеличения версии (например, вход в другой вкладке выставил
        // cookie, а рефетч `/me` в этой вкладке вернул другого пользователя):
        // 401 относится к старой сессии — тихо выходим.
        if (
          currentSessionVersion !== sessionVersionAtSubmit ||
          currentUserId !== userIdAtSubmit
        )
          return;

        // A recovery or a new login can win while cache cleanup is pending.
        // Only report the 401 if this request still owns the expired session.
        const cleared = await clearSession(queryClient, {
          expectedSessionVersion: sessionVersionAtSubmit,
          isCurrent: () =>
            queryClient.getQueryData<User | null>(sessionQueryKey)?.id ===
            userIdAtSubmit,
        });
        if (!cleared) return;

        toast.error("Войдите в аккаунт, чтобы создать пространство.");
        // Protected AuthGuard owns navigation and preserves the current returnTo.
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
