import type {
  Message,
  SendMessageAck,
  SendMessageError,
  SendMessagePayload,
} from "@app/shared";

import { getActiveConnection } from "@/shared/realtime";
import type { QueryClient } from "@tanstack/react-query";
import { updateMessageHistory } from "../history/message-history-cache";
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
      reason:
        | "connection_unavailable"
        | "ack_failed"
        | "unavailable"
        | "rate_limited";
    }
  | {
      status: "failed";
      reason: Exclude<SendMessageError, "unavailable" | "rate_limited">;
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
    if (ack.error === "unavailable" || ack.error === "rate_limited") {
      return {
        status: "retry",
        reason: ack.error,
      };
    }

    return {
      status: "failed",
      reason: ack.error,
    };
  }

  const { message } = ack;
  try {
    updateDirectMessagesCache(queryClient, message, connection.isCurrent);
  } catch (error) {
    console.error("Не удалось обновить список личных переписок", error);
  }

  const historyUpdate = Promise.resolve()
    .then(() =>
      updateMessageHistory(
        queryClient,
        payload.conversationId,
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
