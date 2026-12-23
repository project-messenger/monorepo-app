"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";

import { useSession } from "@/shared/api";
import { useDirectMessageDraftStore } from "@/entities/conversation";

type AuthContextValue = ReturnType<typeof useSession>;

const AuthContext = createContext<AuthContextValue | null>(null);

type AuthProviderProps = { children: ReactNode };

/**
 * Проверяет сессию на верхнем уровне один раз на загрузке приложения: тот же
 * кэш `sessionQueryKey`, что пишут login/logout, поэтому guard'ы читают
 * состояние отсюда и не делают лишних запросов. Children всегда рендерятся —
 * решение о перехвате принимает guard.
 */
function AuthProvider(props: AuthProviderProps) {
  const { children } = props;
  const session = useSession();
  const userId =
    session.data === undefined ? undefined : (session.data?.id ?? null);

  useEffect(() => {
    if (userId === undefined) {
      return;
    }

    let isCurrent = true;

    async function initializeDrafts(ownerId: string | null) {
      const store = useDirectMessageDraftStore;

      if (!store.getState().isInitialized && !store.persist?.hasHydrated()) {
        await store.persist?.rehydrate();
      }

      if (isCurrent) {
        store.getState().setUser(ownerId);
      }
    }

    void initializeDrafts(userId);

    return () => {
      isCurrent = false;
    };
  }, [userId]);

  return (
    <AuthContext.Provider value={session}>{children}</AuthContext.Provider>
  );
}

/**
 * Доступ к состоянию сессии из `AuthProvider`. Вызывать только внутри
 * провайдера: иначе это ошибка разработчика, а не «нет сессии».
 */
function useAuth() {
  const context = useContext(AuthContext);

  if (context === null) {
    throw new Error("useAuth должен использоваться внутри AuthProvider");
  }

  return context;
}

export { AuthProvider, useAuth };
