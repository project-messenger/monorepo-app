"use client";

import { UserSchema } from "@app/shared";
import { useQuery } from "@tanstack/react-query";

import { authControllerMe } from "./generated/auth/auth";
import { ApiError } from "./http";

/**
 * Ключ кэша сессии. Свой, а не `getAuthControllerMeQueryKey()`: у `useSession`
 * в кэше `User | null`, у `useAuthControllerMe` — `User`, а 401 там ошибка.
 * На одном ключе хуки делили бы одну запись, и `useAuthControllerMe` получил бы
 * `null` вместо ошибки. После логина: `queryClient.setQueryData(sessionQueryKey, user)`.
 */
export const sessionQueryKey = ["session"] as const;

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
