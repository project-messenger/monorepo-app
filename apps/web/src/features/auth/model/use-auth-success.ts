"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import {
  getWorkspacesControllerFindMineQueryOptions,
  sessionQueryKey,
  type User,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { safeRelativePath } from "../lib/return-path";
import { getAuthDestination } from "./auth-destination";

/**
 * Единая точка «вход выполнен» для логина и подтверждения почты: не дублируем
 * обновление кэша сессии и переход в двух формах. Пишем пользователя в кэш
 * сессии (apps/web/docs/state-and-data.md); если пришёл безопасный returnTo —
 * сразу возвращаем на него. Иначе загружаем список пространств и ведём в
 * первое пространство — либо на экран создания пространства
 * (/create-workspace), если пространств нет. Если список не загрузился,
 * всё равно уходим с экрана входа, на /overview: пользователь вошёл.
 * Перед записью отменяем активные запросы и чистим кэш, чтобы
 * следующий пользователь на этом устройстве не увидел чужие данные.
 */
export function useAuthSuccess() {
  const queryClient = useQueryClient();
  const router = useRouter();

  async function finish(user: User, options?: { returnTo?: string | null }) {
    await queryClient.cancelQueries();
    queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] !== sessionQueryKey[0],
    });
    queryClient.setQueryData(sessionQueryKey, user);

    // `?returnTo=` с экрана входа: человек шёл на конкретную страницу, возвращаем туда.
    const returnTo = safeRelativePath(options?.returnTo);
    if (returnTo) {
      router.push(returnTo);
      return;
    }

    try {
      const workspaces = await queryClient.fetchQuery(
        getWorkspacesControllerFindMineQueryOptions(),
      );
      router.push(getAuthDestination(workspaces));
    } catch {
      router.push(ROUTES.OVERVIEW);
    }
  }

  return { finish };
}
