"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type {
  CreateGithubConnectionRequest,
  GithubConnection,
  GithubControllerRemoveConnectionParams,
  GithubSettings,
  UpdateGithubConnectionRequest,
} from "@/shared/api";
import {
  getGithubControllerFindSettingsQueryKey,
  useGithubAuthLinkControllerUnlink,
  useGithubControllerCreateConnection,
  useGithubControllerRemoveConnection,
  useGithubControllerUpdateConnection,
} from "@/shared/api";

import {
  githubSettingsErrorMessage,
  isGithubSettingsOutdatedError,
  isGithubSettingsQueryKey,
} from "./github-settings";

function useApplyGithubConnection(workspaceId: string, projectId: string) {
  const queryClient = useQueryClient();
  const queryKey = getGithubControllerFindSettingsQueryKey(
    workspaceId,
    projectId,
  );
  return (connection: GithubConnection | null) => {
    // Сначала фиксируем результат мутации в кэше: даже если последующий GET
    // настроек упадёт, экран покажет уже применённое изменение.
    queryClient.setQueryData<GithubSettings>(queryKey, (settings) =>
      settings === undefined ? settings : { ...settings, connection },
    );
    void queryClient.invalidateQueries({ queryKey });
  };
}

function useReloadGithubSettingsOnOutdatedError(
  workspaceId: string,
  projectId: string,
) {
  const queryClient = useQueryClient();
  const queryKey = getGithubControllerFindSettingsQueryKey(
    workspaceId,
    projectId,
  );
  return async (error: unknown) => {
    if (isGithubSettingsOutdatedError(error)) {
      await queryClient.invalidateQueries({ queryKey });
    }
  };
}

type GithubConnectResult =
  { ok: true; error: null } | { ok: false; error: unknown };

function useGithubConnect(workspaceId: string, projectId: string) {
  const applyConnection = useApplyGithubConnection(workspaceId, projectId);
  const mutation = useGithubControllerCreateConnection({
    mutation: { onSuccess: (connection) => applyConnection(connection) },
  });

  const connect = async (
    data: CreateGithubConnectionRequest,
  ): Promise<GithubConnectResult> => {
    try {
      await mutation.mutateAsync({ id: workspaceId, projectId, data });
      toast.success("Репозиторий подключён");
      return { ok: true, error: null };
    } catch (error) {
      toast.error(githubSettingsErrorMessage(error));
      return { ok: false, error };
    }
  };

  return { connect, isPending: mutation.isPending };
}

function useGithubUpdate(workspaceId: string, projectId: string) {
  const applyConnection = useApplyGithubConnection(workspaceId, projectId);
  const reloadOnOutdatedError = useReloadGithubSettingsOnOutdatedError(
    workspaceId,
    projectId,
  );
  const mutation = useGithubControllerUpdateConnection({
    mutation: { onSuccess: (connection) => applyConnection(connection) },
  });

  const update = async (data: UpdateGithubConnectionRequest) => {
    try {
      await mutation.mutateAsync({ id: workspaceId, projectId, data });
      toast.success("Настройки GitHub сохранены");
      return true;
    } catch (error) {
      toast.error(githubSettingsErrorMessage(error));
      await reloadOnOutdatedError(error);
      return false;
    }
  };

  return { update, isPending: mutation.isPending };
}

function useGithubDisconnect(workspaceId: string, projectId: string) {
  const applyConnection = useApplyGithubConnection(workspaceId, projectId);
  const reloadOnOutdatedError = useReloadGithubSettingsOnOutdatedError(
    workspaceId,
    projectId,
  );
  const mutation = useGithubControllerRemoveConnection({
    mutation: { onSuccess: () => applyConnection(null) },
  });

  const disconnect = async (params: GithubControllerRemoveConnectionParams) => {
    try {
      await mutation.mutateAsync({ id: workspaceId, projectId, params });
      toast.success("Репозиторий отключён");
      return true;
    } catch (error) {
      toast.error(githubSettingsErrorMessage(error));
      await reloadOnOutdatedError(error);
      return false;
    }
  };

  return { disconnect, isPending: mutation.isPending };
}

function useGithubUnlinkAccount() {
  const queryClient = useQueryClient();
  // Привязка общая для пользователя, поэтому обновляем настройки GitHub
  // во всех закэшированных проектах, а не только в текущем.
  const isGithubSettingsQuery = (query: { queryKey: ReadonlyArray<unknown> }) =>
    isGithubSettingsQueryKey(query.queryKey);
  const mutation = useGithubAuthLinkControllerUnlink({
    mutation: {
      onSuccess: () => {
        // Сначала фиксируем результат в кэше: даже если последующий GET
        // настроек упадёт, экран сразу покажет аккаунт отвязанным.
        queryClient.setQueriesData<GithubSettings>(
          { predicate: isGithubSettingsQuery },
          (settings) =>
            settings === undefined
              ? settings
              : {
                  ...settings,
                  viewer: {
                    ...settings.viewer,
                    githubLogin: null,
                    githubLinked: false,
                  },
                },
        );
        void queryClient.invalidateQueries({
          predicate: isGithubSettingsQuery,
        });
      },
    },
  });

  const unlink = async () => {
    try {
      await mutation.mutateAsync();
      toast.success("GitHub-аккаунт отключён");
      return true;
    } catch (error) {
      toast.error(githubSettingsErrorMessage(error));
      return false;
    }
  };

  return { unlink, isPending: mutation.isPending };
}

export {
  useGithubConnect,
  useGithubUpdate,
  useGithubDisconnect,
  useGithubUnlinkAccount,
};
