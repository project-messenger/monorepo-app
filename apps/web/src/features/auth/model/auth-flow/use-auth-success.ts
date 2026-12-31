"use client";

import { useQueryClient } from "@tanstack/react-query";

import type { User } from "@/shared/api";

import { storeSessionUser } from "../session/store-session-user";

/**
 * Единая точка «вход выполнен» для логина и подтверждения почты. Здесь только
 * обновляется сессия и очищается приватный кэш предыдущего пользователя.
 * Переходом единолично владеет guest AuthGuard: он читает returnTo из URL либо
 * выбирает первое пространство, поэтому успешный вход не даёт двух навигаций.
 */
export function useAuthSuccess() {
  const queryClient = useQueryClient();

  async function finish(user: User) {
    return storeSessionUser(queryClient, user);
  }

  return { finish };
}
