import type {
  Message,
  MessageError,
  SendMessageAck,
  SendMessagePayload,
} from "@app/shared";
import { sessionQueryKey, type User } from "@/shared/api";

import { getActiveConnection } from "@/shared/realtime";
import type { QueryClient } from "@tanstack/react-query";
import { updateMessageHistoryScope } from "../history/message-history-cache";
import { updateDirectMessagesCache } from "../direct-messages/direct-messages-cache";

const SEND_ACK_TIMEOUT_MS = 10_000;

type SendMessageResult =
  | {
      status: "sent";
      message: Message;
      historyUpdate: Promise<boolean>;
    }
  | { status: "cancelled" }
  | {
      status: "retry";
      reason: "connection_unavailable" | "ack_failed" | "unavailable";
    }
  | {
      status: "failed";
      reason: Exclude<MessageError, "unavailable">;
    };

/** Отправляет сообщение через активное WebSocket-соединение. */
async function sendMessage(
  queryClient: QueryClient,
  payload: SendMessagePayload,
): Promise<SendMessageResult> {
  const connection = getActiveConnection();

  if (!connection) {
    return {
      status: "retry",
      reason: "connection_unavailable",
    };
  }

  let ack: SendMessageAck;

  try {
    ack = await connection.socket
      .timeout(SEND_ACK_TIMEOUT_MS)
      .emitWithAck("message:send", payload);
  } catch {
    return connection.isCurrent()
      ? { status: "retry", reason: "ack_failed" }
      : { status: "cancelled" };
  }

  if (!connection.isCurrent()) {
    return { status: "cancelled" };
  }

  if (!ack.ok) {
    if (ack.error === "unavailable") {
      return {
        status: "retry",
        reason: "unavailable",
      };
    }

    return {
      status: "failed",
      reason: ack.error,
    };
  }

  const { message } = ack;

  const currentUser = queryClient.getQueryData<User | null>(sessionQueryKey);

  if (!currentUser) {
    return { status: "cancelled" };
  }

  if (
    message.clientId !== payload.clientId ||
    message.conversationId !== payload.conversationId ||
    message.parentId !== (payload.parentId ?? null) ||
    message.userId !== currentUser.id
  ) {
    return {
      status: "retry",
      reason: "ack_failed",
    };
  }

  try {
    updateDirectMessagesCache(queryClient, message, connection.isCurrent);
  } catch (error) {
    console.error("Не удалось обновить список личных переписок", error);
  }

  const historyUpdate = Promise.resolve()
    .then(() =>
      updateMessageHistoryScope(
        queryClient,
        payload.conversationId,
        message.parentId,
        [message],
        connection.isCurrent,
      ),
    )
    .catch((error: unknown) => {
      console.error(
        "Не удалось обновить историю после отправки сообщения",
        error,
      );

      return false;
    });

  return {
    status: "sent",
    message,
    historyUpdate,
  };
}

export { sendMessage };
export type { SendMessageResult };
