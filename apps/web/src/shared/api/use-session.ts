"use client";

import { UserSchema } from "@app/shared";
import { useQuery } from "@tanstack/react-query";

import {
  authControllerMe,
  getAuthControllerMeQueryKey,
} from "./generated/auth/auth";
import { ApiError } from "./http";

/**
 * Ключ кэша сессии — тот же, что у сгенерированного `useAuthControllerMe`:
 * одна запись «кто я». После логина её можно обновить через
 * `queryClient.setQueryData(sessionQueryKey, user)`.
 */
export const sessionQueryKey = getAuthControllerMeQueryKey();

/**
 * Текущий пользователь: `User`, если вошёл, `null`, если нет (бэкенд ответил 401).
 * Остальные ошибки (500, нет сети, ответ не совпал с UserSchema) — в `error`.
 * Для сессии используйте этот хук, а не `useAuthControllerMe`: там 401 — ошибка.
 *
 * Проверка через UserSchema осталась из шаблона. Нужна ли фронтенду проверка
 * ответов во время работы — решение фронтенда, открыто: docs/backlog/auth.md.
 */
export function useSession() {
  return useQuery({
    queryKey: sessionQueryKey,
    queryFn: async ({ signal }) => {
      try {
        return UserSchema.parse(await authControllerMe({ signal }));
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}
