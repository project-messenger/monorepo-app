"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type {
  CreateGithubConnectionRequest,
  UpdateGithubConnectionRequest,
} from "@/shared/api";
import {
  getGithubControllerFindSettingsQueryKey,
  useGithubControllerCreateConnection,
  useGithubControllerRemoveConnection,
  useGithubControllerUpdateConnection,
} from "@/shared/api";

import { githubSettingsErrorMessage } from "./github-settings";

function useInvalidateGithubSettings(workspaceId: string, projectId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: getGithubControllerFindSettingsQueryKey(workspaceId, projectId),
    });
}

function useGithubConnect(workspaceId: string, projectId: string) {
  const invalidate = useInvalidateGithubSettings(workspaceId, projectId);
  const mutation = useGithubControllerCreateConnection({
    mutation: { onSuccess: () => invalidate() },
  });

  const connect = async (data: CreateGithubConnectionRequest) => {
    try {
      await mutation.mutateAsync({ id: workspaceId, projectId, data });
      toast.success("Репозиторий подключён");
      return true;
    } catch (error) {
      toast.error(githubSettingsErrorMessage(error));
      return false;
    }
  };

  return { connect, isPending: mutation.isPending };
}

function useGithubUpdate(workspaceId: string, projectId: string) {
  const invalidate = useInvalidateGithubSettings(workspaceId, projectId);
  const mutation = useGithubControllerUpdateConnection({
    mutation: { onSuccess: () => invalidate() },
  });

  const update = async (data: UpdateGithubConnectionRequest) => {
    try {
      await mutation.mutateAsync({ id: workspaceId, projectId, data });
      toast.success("Настройки GitHub сохранены");
      return true;
    } catch (error) {
      toast.error(githubSettingsErrorMessage(error));
      return false;
    }
  };

  return { update, isPending: mutation.isPending };
}

function useGithubDisconnect(workspaceId: string, projectId: string) {
  const invalidate = useInvalidateGithubSettings(workspaceId, projectId);
  const mutation = useGithubControllerRemoveConnection({
    mutation: { onSuccess: () => invalidate() },
  });

  const disconnect = async () => {
    try {
      await mutation.mutateAsync({ id: workspaceId, projectId });
      toast.success("Репозиторий отключён");
      return true;
    } catch (error) {
      toast.error(githubSettingsErrorMessage(error));
      return false;
    }
  };

  return { disconnect, isPending: mutation.isPending };
}

export { useGithubConnect, useGithubUpdate, useGithubDisconnect };
