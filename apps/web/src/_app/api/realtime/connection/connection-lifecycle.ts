import type {
  Message,
  SocketException,
  TypingChangedPayload,
} from "@app/shared";
import type { QueryClient } from "@tanstack/react-query";
import {
  updateMessageHistory,
  refreshDirectMessagesLists,
  useTypingStore,
} from "@/entities/conversation";

import { sessionQueryKey, type User } from "@/shared/api";
import {
  disposeSocket,
  getSocket,
  getActiveConnection,
  registerActiveConnection,
  useConnectionStore,
} from "@/shared/realtime";

import { recoverSession } from "./session-recovery";
import { createMessageSyncManager } from "../sync/manager/message-sync-manager";
import { hasPendingSessionOperation } from "@/features/auth";

const RETRY_DELAY_MS = 3_000;
const DISCONNECT_TIMEOUT_MS = 3_000;

type SetupRealtimeConnectionOptions = {
  userId: string;
  queryClient: QueryClient;
};

/** Управляет жизненным циклом Socket.IO-соединения. */
function setupRealtimeConnection(
  options: SetupRealtimeConnectionOptions,
): () => void {
  const { userId, queryClient } = options;

  const socket = getSocket();
  const { setStatus } = useConnectionStore.getState();

  const abortController = new AbortController();
  const { signal } = abortController;

  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let disconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let isRecovering = false;
  let unregisterActiveConnection: (() => void) | undefined;

  function isCurrentSession() {
    return (
      !signal.aborted &&
      queryClient.getQueryData<User | null>(sessionQueryKey)?.id === userId
    );
  }

  const messageSyncManager = createMessageSyncManager({
    socket,
    queryClient,
    isCurrentSession: () => !isRecovering && isCurrentSession(),
  });

  function clearRetryTimer() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }

  function clearDisconnectTimer() {
    clearTimeout(disconnectTimer);
    disconnectTimer = undefined;
  }

  function clearActiveConnection() {
    unregisterActiveConnection?.();
    unregisterActiveConnection = undefined;
    useTypingStore.getState().clearAll();
  }

  function scheduleReconnect() {
    if (
      !isCurrentSession() ||
      isRecovering ||
      retryTimer !== undefined ||
      socket.active ||
      socket.connected
    ) {
      return;
    }

    setStatus("reconnecting");

    retryTimer = setTimeout(() => {
      retryTimer = undefined;

      if (isCurrentSession() && !socket.active && !socket.connected) {
        socket.connect();
      }
    }, RETRY_DELAY_MS);
  }

  function finishRecovery() {
    clearDisconnectTimer();
    isRecovering = false;

    if (isCurrentSession() && !socket.active && !socket.connected) {
      socket.connect();
    }
  }

  function scheduleSessionCheck() {
    if (!isCurrentSession() || retryTimer !== undefined) return;

    retryTimer = setTimeout(() => {
      retryTimer = undefined;

      if (!isCurrentSession()) return;

      // Не проверяем старый кэш, пока подтверждённый переход сессии не завершён.
      if (hasPendingSessionOperation(queryClient)) {
        scheduleSessionCheck();
        return;
      }

      void checkSession();
    }, RETRY_DELAY_MS);
  }

  async function checkSession() {
    const result = await recoverSession(queryClient, userId, signal);

    if (signal.aborted) {
      return;
    }

    switch (result) {
      case "valid":
        if (socket.connected) {
          disconnectTimer = setTimeout(() => {
            disconnectTimer = undefined;

            socket.disconnect();
            finishRecovery();
          }, DISCONNECT_TIMEOUT_MS);
        } else {
          finishRecovery();
        }
        break;

      case "unavailable":
        scheduleSessionCheck();
        break;

      case "cancelled":
        socket.disconnect();

        // Отмена старой проверки не означает завершение текущей сессии.
        if (isCurrentSession()) {
          scheduleSessionCheck();
        } else {
          setStatus("offline");
        }
        break;

      case "expired":
      case "changed":
        socket.disconnect();
        setStatus("offline");
        break;
    }
  }

  function startRecovery() {
    if (isRecovering || !isCurrentSession()) {
      return;
    }

    isRecovering = true;
    clearActiveConnection();
    messageSyncManager.onDisconnect();
    clearRetryTimer();

    setStatus("reconnecting");

    if (!socket.connected && socket.active) {
      socket.disconnect();
    }

    void checkSession();
  }

  function handleConnect() {
    if (isRecovering || !isCurrentSession()) {
      socket.disconnect();
      return;
    }

    clearRetryTimer();
    useTypingStore.getState().clearAll();
    unregisterActiveConnection = registerActiveConnection(
      socket,
      () => !isRecovering && isCurrentSession(),
    );
    setStatus("connected");

    messageSyncManager.onConnect();
    const connection = getActiveConnection();

    if (connection) {
      refreshDirectMessagesLists(queryClient, connection.isCurrent);
    }
  }

  function handleDisconnect(reason: string) {
    if (signal.aborted) {
      return;
    }
    clearActiveConnection();
    messageSyncManager.onDisconnect();

    if (isRecovering) {
      if (socket.active) {
        socket.disconnect();
      }

      if (disconnectTimer !== undefined) {
        finishRecovery();
      }

      return;
    }

    if (reason === "io server disconnect") {
      startRecovery();
      return;
    }

    setStatus(socket.active ? "reconnecting" : "offline");
  }

  function handleConnectError(error: Error) {
    if (isRecovering) {
      return;
    }

    if (error.message === "unauthorized") {
      startRecovery();
      return;
    }

    if (socket.active) {
      setStatus("reconnecting");
      return;
    }

    if (error.message === "unavailable") {
      scheduleReconnect();
      return;
    }

    setStatus("offline");
  }

  function handleException(error: SocketException) {
    if (error.statusCode === 401) {
      startRecovery();
    }
  }

  function handleTypingChange(payload: TypingChangedPayload) {
    if (isRecovering || !isCurrentSession() || payload.userId === userId) {
      return;
    }

    const connection = getActiveConnection();

    if (!connection || connection.socket !== socket) {
      return;
    }

    useTypingStore.getState().applyTypingEvent(payload);
  }

  function handleMessageChange(message: Message) {
    if (isRecovering || !isCurrentSession()) {
      return;
    }

    const connection = getActiveConnection();

    if (!connection || connection.socket !== socket) {
      return;
    }

    void updateMessageHistory(
      queryClient,
      message.conversationId,
      [message],
      connection.isCurrent,
    ).catch((error: unknown) => {
      console.error("Не удалось обработать входящее сообщение", error);
    });
  }

  function handleNewMessage(message: Message) {
    if (message.kind === "user" && message.userId) {
      handleTypingChange({
        conversationId: message.conversationId,
        parentId: message.parentId,
        userId: message.userId,
        isTyping: false,
      });
    }

    handleMessageChange(message);
  }

  socket.on("connect", handleConnect);
  socket.on("disconnect", handleDisconnect);
  socket.on("connect_error", handleConnectError);
  socket.on("exception", handleException);
  socket.on("message:new", handleNewMessage);
  socket.on("message:updated", handleMessageChange);
  socket.on("typing:changed", handleTypingChange);

  setStatus("connecting");
  socket.connect();

  return () => {
    abortController.abort();
    clearActiveConnection();
    messageSyncManager.dispose();

    clearRetryTimer();
    clearDisconnectTimer();

    socket.off("connect", handleConnect);
    socket.off("disconnect", handleDisconnect);
    socket.off("connect_error", handleConnectError);
    socket.off("exception", handleException);
    socket.off("message:new", handleNewMessage);
    socket.off("message:updated", handleMessageChange);
    socket.off("typing:changed", handleTypingChange);

    disposeSocket();
    setStatus("offline");
  };
}

export { setupRealtimeConnection };
