import type { Message, MessageError, Seq, SyncMessagesAck } from "@app/shared";

import type { RealtimeSocket } from "@/shared/realtime";

const SYNC_ACK_TIMEOUT_MS = 10_000;

type MessageSyncOptions = {
  socket: RealtimeSocket;
  conversationId: string;
  afterChangeSeq: Seq;
  isCurrent: () => boolean;
  applyMessages: (messages: readonly Message[]) => boolean | Promise<boolean>;
};

type MessageSyncResult =
  | { status: "synced"; lastChangeSeq: Seq }
  | { status: "cancelled" }
  | { status: "retry"; reason: "ack_failed" | "unavailable" }
  | {
      status: "failed";
      reason: Exclude<MessageError, "unavailable"> | "invalid_response";
    };

/** Получает и применяет все порции изменений переписки. */
async function syncConversationMessages(
  options: MessageSyncOptions,
): Promise<MessageSyncResult> {
  const { socket, conversationId, isCurrent, applyMessages } = options;

  let afterChangeSeq = options.afterChangeSeq;

  function canSync() {
    return socket.connected && isCurrent();
  }

  while (canSync()) {
    let ack: SyncMessagesAck;

    try {
      ack = await socket
        .timeout(SYNC_ACK_TIMEOUT_MS)
        .emitWithAck("message:sync", {
          conversationId,
          afterChangeSeq,
        });
    } catch {
      return canSync()
        ? { status: "retry", reason: "ack_failed" }
        : { status: "cancelled" };
    }

    if (!canSync()) {
      return { status: "cancelled" };
    }

    if (!ack.ok) {
      if (ack.error === "unavailable") {
        return { status: "retry", reason: "unavailable" };
      }

      return { status: "failed", reason: ack.error };
    }

    if (BigInt(ack.lastChangeSeq) < BigInt(afterChangeSeq)) {
      return { status: "failed", reason: "invalid_response" };
    }

    let nextChangeSeq = ack.lastChangeSeq;

    if (ack.hasMore) {
      const lastMessage = ack.messages[ack.messages.length - 1];

      if (
        !lastMessage ||
        BigInt(lastMessage.changeSeq) <= BigInt(afterChangeSeq) ||
        BigInt(lastMessage.changeSeq) > BigInt(ack.lastChangeSeq)
      ) {
        return { status: "failed", reason: "invalid_response" };
      }

      nextChangeSeq = lastMessage.changeSeq;
    }

    const applied = await applyMessages(ack.messages);

    if (!applied || !canSync()) {
      return { status: "cancelled" };
    }

    if (!ack.hasMore) {
      return {
        status: "synced",
        lastChangeSeq: ack.lastChangeSeq,
      };
    }

    afterChangeSeq = nextChangeSeq;
  }

  return { status: "cancelled" };
}

export { syncConversationMessages };
export type { MessageSyncResult };
