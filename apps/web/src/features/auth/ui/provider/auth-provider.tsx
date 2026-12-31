"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { sessionQueryKey, useSession } from "@/shared/api";

import { clearSession } from "../../model/session/handle-expired-session";
import { storeSessionUser } from "../../model/session/store-session-user";
import {
  getSessionOwnerId,
  hasPendingSessionOperation,
  sessionNeedsVerification,
  setSessionNeedsVerification,
  setSessionOwnerId,
} from "../../model/session/session-version";
import { useSessionCoordinatorRevision } from "../../model/session/use-session-coordinator-revision";
import {
  ensureDirectMessageDraftStoreHydrated,
  setDirectMessageDraftOwner,
} from "../../model/session/session-drafts";

type AuthContextValue = ReturnType<typeof useSession> & {
  sessionNeedsVerification: boolean;
  sessionOwnerTransitioning: boolean;
};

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
  const queryClient = useQueryClient();
  const session = useSession();
  const coordinatorRevision = useSessionCoordinatorRevision(queryClient);
  const sessionUser = session.data;
  const sessionError = session.error;
  const ownerId = getSessionOwnerId(queryClient);
  const needsVerification = sessionNeedsVerification(queryClient);
  const sessionOwnerTransitioning =
    sessionUser !== undefined && ownerId !== (sessionUser?.id ?? null);
  const isSessionOperationPending = hasPendingSessionOperation(queryClient);

  useEffect(() => {
    if (sessionUser === undefined || hasPendingSessionOperation(queryClient)) {
      return;
    }

    const isCurrent = () =>
      queryClient.getQueryData<typeof sessionUser>(sessionQueryKey) ===
      sessionUser;
    if (!isCurrent()) return;

    const userId = sessionUser?.id ?? null;
    const ownerId = getSessionOwnerId(queryClient);

    if (ownerId === userId) {
      if (sessionNeedsVerification(queryClient) && sessionError == null) {
        setSessionNeedsVerification(queryClient, false);
      }
      return;
    }

    // При первом открытии сохраняем черновики ранее подтверждённого владельца.
    if (ownerId === undefined) {
      let cancelled = false;

      void ensureDirectMessageDraftStoreHydrated().then(() => {
        if (
          cancelled ||
          !isCurrent() ||
          hasPendingSessionOperation(queryClient) ||
          getSessionOwnerId(queryClient) !== undefined
        ) {
          return;
        }

        setDirectMessageDraftOwner(userId);
        setSessionOwnerId(queryClient, userId);

        if (sessionError == null) {
          setSessionNeedsVerification(queryClient, false);
        }
      });

      return () => {
        cancelled = true;
      };
    }

    // Переход принадлежит общей модели сессии, а не эффекту React.
    // После завершения или отмены координатор уведомит AuthProvider.
    if (sessionUser === null) {
      void clearSession(queryClient, { isCurrent });
    } else {
      void storeSessionUser(queryClient, sessionUser, { isCurrent });
    }
  }, [queryClient, sessionUser, sessionError, coordinatorRevision]);

  return (
    <AuthContext.Provider
      value={{
        ...session,
        sessionNeedsVerification: needsVerification,
        sessionOwnerTransitioning:
          sessionOwnerTransitioning || isSessionOperationPending,
      }}
    >
      {children}
    </AuthContext.Provider>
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
