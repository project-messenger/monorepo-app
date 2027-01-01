import type { TypingSetPayload } from "@app/shared";

import {
  getActiveConnection,
  type ActiveRealtimeConnection,
} from "@/shared/realtime";

const TYPING_INTERVAL_MS = 2_000;
const TYPING_BURST_SIZE = 2;

const MAX_CREDIT_MS = TYPING_INTERVAL_MS * TYPING_BURST_SIZE;

type TypingRateState = {
  creditMs: number;
  updatedAt: number;
  lastTrueAt?: number;
};

/** Лимиты набора по соединению и переписке, включая все её ветки. */
const limitsByConnection = new WeakMap<
  ActiveRealtimeConnection,
  Map<string, TypingRateState>
>();

/** Отправляет состояние набора с учётом клиентского тротлинга. */
function setTyping(payload: TypingSetPayload): boolean {
  const connection = getActiveConnection();

  if (!connection) {
    return false;
  }

  let limits = limitsByConnection.get(connection);

  if (!limits) {
    limits = new Map<string, TypingRateState>();
    limitsByConnection.set(connection, limits);
  }

  const now = performance.now();
  const previous = limits.get(payload.conversationId);

  const creditMs = Math.min(
    MAX_CREDIT_MS,
    (previous?.creditMs ?? MAX_CREDIT_MS) +
      (now - (previous?.updatedAt ?? now)),
  );

  if (creditMs < TYPING_INTERVAL_MS) {
    return false;
  }

  if (
    payload.isTyping &&
    previous?.lastTrueAt !== undefined &&
    now - previous.lastTrueAt < TYPING_INTERVAL_MS
  ) {
    return false;
  }

  try {
    connection.socket.emit("typing:set", payload);

    limits.set(payload.conversationId, {
      creditMs: creditMs - TYPING_INTERVAL_MS,
      updatedAt: now,
      lastTrueAt: payload.isTyping ? now : previous?.lastTrueAt,
    });

    return true;
  } catch {
    return false;
  }
}

export { setTyping };
