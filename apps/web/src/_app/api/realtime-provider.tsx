"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  ClientToServerEvents,
  Message,
  ServerToClientEvents,
  TaskCard,
  TaskDeletedPayload,
  TaskMoveResult,
} from "@app/shared";
import type { Socket } from "socket.io-client";

import { useAuth } from "@/features/auth";
import { disconnectRealtimeSocket, getRealtimeSocket } from "@/shared/api";

type RealtimeProviderProps = {
  children: ReactNode;
};

/** Pause before retrying a refused middleware handshake (`unavailable`). */
const RETRY_CONNECT_MS = 5_000;

function invalidatesMessagesKey(key: unknown, conversationId: string): boolean {
  if (typeof key !== "string") return false;
  const base = `/api/conversations/${conversationId}/messages`;
  return key === base || key.startsWith(`${base}/`);
}

function invalidatesProjectKey(key: unknown, projectId: string): boolean {
  if (typeof key !== "string") return false;
  if (!key.includes(`/projects/${projectId}/`)) return false;
  if (key.includes("/pull-requests")) return false;
  return key.includes("/board") || key.includes("/tasks");
}

/**
 * Одно WebSocket-соединение на приложение (docs/websocket.md). События не
 * хранят данные в отдельном store, а инвалидируют нужные запросы TanStack
 * Query: страницы перечитывают HTTP с проверкой доступа и правами текущего
 * пользователя.
 */
function RealtimeProvider(props: RealtimeProviderProps) {
  const { children } = props;
  const queryClient = useQueryClient();
  const { data: session, refetch: refetchSession } = useAuth();
  const userId = session?.id;

  useEffect(() => {
    if (!userId) {
      disconnectRealtimeSocket();
      return;
    }

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> =
      getRealtimeSocket();
    let mounted = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const refreshMessages = (message: Message) => {
      void queryClient.invalidateQueries({
        predicate: (query) =>
          invalidatesMessagesKey(query.queryKey[0], message.conversationId),
      });
    };
    const refreshTaskPullRequests = (payload: { taskIds: string[] }) => {
      for (const taskId of payload.taskIds) {
        void queryClient.invalidateQueries({
          predicate: (query) => {
            const key = query.queryKey[0];
            return (
              typeof key === "string" &&
              key.endsWith(`/tasks/${taskId}/pull-requests`)
            );
          },
        });
      }
    };
    const refreshProjectData = (task: TaskCard) => {
      void queryClient.invalidateQueries({
        predicate: (query) =>
          invalidatesProjectKey(query.queryKey[0], task.projectId),
      });
    };
    const refreshTaskDeleted = (payload: TaskDeletedPayload) => {
      void queryClient.invalidateQueries({
        predicate: (query) => {
          const key = query.queryKey[0];
          return (
            typeof key === "string" && key.includes(`/tasks/${payload.taskId}`)
          );
        },
      });
    };
    const refreshTaskMoved = (payload: TaskMoveResult) => {
      refreshProjectData(payload.task);
    };
    const refreshBoardColumns = () => {
      void queryClient.invalidateQueries({
        predicate: (query) => {
          const key = query.queryKey[0];
          return (
            typeof key === "string" &&
            (key.includes("/board") || key.includes("/tasks/statuses"))
          );
        },
      });
    };
    const refreshAfterReconnect = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      void queryClient.invalidateQueries();
    };
    const handleConnectError = (error: Error) => {
      if (!mounted) return;
      if (error.message === "unauthorized") {
        void refetchSession().then((result) => {
          if (mounted && result.data) socket.connect();
        });
        return;
      }
      if (error.message === "unavailable" && retryTimer === null) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (mounted) socket.connect();
        }, RETRY_CONNECT_MS);
      }
    };
    const handleException = (exception: { statusCode?: number }) => {
      if (exception.statusCode !== 401) return;
      socket.disconnect();
      void refetchSession().then((result) => {
        if (mounted && result.data) socket.connect();
      });
    };
    const handleDisconnect = (reason: string) => {
      if (!mounted || reason !== "io server disconnect") return;
      void refetchSession().then((result) => {
        if (mounted && result.data) socket.connect();
      });
    };

    socket.on("connect", refreshAfterReconnect);
    socket.on("connect_error", handleConnectError);
    socket.on("disconnect", handleDisconnect);
    socket.on("exception", handleException);
    socket.on("message:new", refreshMessages);
    socket.on("github:pull_requests_updated", refreshTaskPullRequests);
    socket.on("task:created", refreshProjectData);
    socket.on("task:updated", refreshProjectData);
    socket.on("task:archived", refreshProjectData);
    socket.on("task:restored", refreshProjectData);
    socket.on("task:deleted", refreshTaskDeleted);
    socket.on("task:moved", refreshTaskMoved);
    socket.on("board:columns_updated", refreshBoardColumns);

    // Handlers are attached before connecting: the server joins project
    // rooms asynchronously, and an event right after `connect` must not be
    // missed.
    if (!socket.connected) socket.connect();

    return () => {
      mounted = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
      socket.off("connect", refreshAfterReconnect);
      socket.off("connect_error", handleConnectError);
      socket.off("disconnect", handleDisconnect);
      socket.off("exception", handleException);
      socket.off("message:new", refreshMessages);
      socket.off("github:pull_requests_updated", refreshTaskPullRequests);
      socket.off("task:created", refreshProjectData);
      socket.off("task:updated", refreshProjectData);
      socket.off("task:archived", refreshProjectData);
      socket.off("task:restored", refreshProjectData);
      socket.off("task:deleted", refreshTaskDeleted);
      socket.off("task:moved", refreshTaskMoved);
      socket.off("board:columns_updated", refreshBoardColumns);
      disconnectRealtimeSocket();
    };
  }, [queryClient, refetchSession, userId]);

  return <>{children}</>;
}

export { RealtimeProvider };
export type { RealtimeProviderProps };
