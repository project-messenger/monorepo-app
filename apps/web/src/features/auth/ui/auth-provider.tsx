"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";

import { sessionQueryKey, useSession } from "@/shared/api";

import { clearSession } from "../model/handle-expired-session";
import { storeSessionUser } from "../model/store-session-user";
import {
  getSessionOwnerId,
  hasPendingSessionOperation,
  sessionNeedsVerification,
  setSessionNeedsVerification,
  setSessionOwnerId,
} from "../model/session-version";
import { useSessionCoordinatorRevision } from "../model/use-session-coordinator-revision";
import {
  ensureDirectMessageDraftStoreHydrated,
  setDirectMessageDraftOwner,
} from "../model/session-drafts";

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
  useSessionCoordinatorRevision(queryClient);
  const sessionUser = session.data;
  const sessionError = session.error;
  const userId =
    sessionUser === undefined ? undefined : (sessionUser?.id ?? null);
  const ownerId = getSessionOwnerId(queryClient);
  const needsVerification = sessionNeedsVerification(queryClient);
  const sessionOwnerTransitioning = userId !== undefined && ownerId !== userId;
  const isSessionOperationPending = hasPendingSessionOperation(queryClient);
  const ownerSyncGeneration = useRef(0);
  const [ownerSyncRetry, setOwnerSyncRetry] = useState(0);

  useEffect(() => {
    if (userId === undefined) {
      return;
    }

    const generation = ++ownerSyncGeneration.current;
    const isCurrent = () =>
      ownerSyncGeneration.current === generation &&
      (queryClient.getQueryData<typeof sessionUser>(sessionQueryKey)?.id ??
        null) === userId;

    if (ownerId === userId) {
      if (needsVerification && sessionError == null) {
        setSessionNeedsVerification(queryClient, false);
      }
      return;
    }

    if (ownerId === undefined) {
      void ensureDirectMessageDraftStoreHydrated().then(() => {
        if (!isCurrent()) return;
        setDirectMessageDraftOwner(userId);
        setSessionOwnerId(queryClient, userId);
        if (sessionError == null) {
          setSessionNeedsVerification(queryClient, false);
        }
      });
      return () => {
        if (ownerSyncGeneration.current === generation) {
          ownerSyncGeneration.current += 1;
        }
      };
    }

    let transition: Promise<boolean>;
    if (sessionUser === null) {
      transition = clearSession(queryClient, { isCurrent });
    } else if (sessionUser === undefined) {
      transition = Promise.resolve(false);
    } else {
      transition = storeSessionUser(queryClient, sessionUser, { isCurrent });
    }
    void transition.then((applied) => {
      if (!applied && ownerSyncGeneration.current === generation) {
        setOwnerSyncRetry((retry) => retry + 1);
      }
    });

    return () => {
      if (ownerSyncGeneration.current === generation) {
        ownerSyncGeneration.current += 1;
      }
    };
  }, [
    queryClient,
    userId,
    sessionUser,
    sessionError,
    ownerId,
    needsVerification,
    ownerSyncRetry,
  ]);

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
