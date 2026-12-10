"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import {
  getWorkspacesControllerFindMineQueryOptions,
  sessionQueryKey,
  type User,
} from "@/shared/api";
import { ROUTES } from "@/shared/config/routes";

/**
 * Единая точка «вход выполнен» для логина и подтверждения почты: не дублируем
 * обновление кэша сессии и переход в двух формах. Пишем пользователя в кэш
 * сессии (apps/web/docs/state-and-data.md), загружаем список пространств и
 * ведём в первое — либо на главную, если пространств нет. Если список не
 * загрузился, всё равно уходим с экрана входа: пользователь вошёл.
 */
export function useAuthSuccess() {
  const queryClient = useQueryClient();
  const router = useRouter();

  async function finish(user: User) {
    queryClient.setQueryData(sessionQueryKey, user);

    try {
      const workspaces = await queryClient.fetchQuery(
        getWorkspacesControllerFindMineQueryOptions(),
      );
      const firstWorkspace = workspaces[0];
      router.push(
        firstWorkspace
          ? ROUTES.workspaceMembers(firstWorkspace.id)
          : ROUTES.LANDING,
      );
    } catch {
      router.push(ROUTES.LANDING);
    }
  }

  return { finish };
}
