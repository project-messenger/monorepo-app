import type { Seq } from "@app/shared";
import type { Query } from "@tanstack/react-query";

import type { MessageHistoryData } from "@/entities/conversation";

import {
  createMessageSyncCursor,
  registerMessageChange,
  type MessageSyncCursor,
} from "../cursor/message-sync-cursor";

type ConversationSyncState = {
  query: Query;
  conversationId: string;
  cursor: MessageSyncCursor;
  snapshotChangeSeq: bigint;
  timer?: ReturnType<typeof setTimeout>;
  operation?: symbol;
  needsSync: boolean;
  blocked: boolean;
};

/** Инициализирует состояние синхронизации переписки. */
function createConversationSyncState(
  query: Query,
  conversationId: string,
  history: MessageHistoryData,
  lastChangeSeq: Seq,
): ConversationSyncState {
  const state: ConversationSyncState = {
    query,
    conversationId,
    cursor: createMessageSyncCursor(lastChangeSeq),
    snapshotChangeSeq: BigInt(lastChangeSeq),
    needsSync: true,
    blocked: false,
  };

  for (const page of history.pages) {
    for (const message of page.messages) {
      registerMessageChange(state.cursor, message.changeSeq);
    }
  }

  return state;
}

/** Учитывает новый серверный снимок без продвижения курсора. */
function updateSyncSnapshot(state: ConversationSyncState, lastChangeSeq: Seq) {
  const snapshotChangeSeq = BigInt(lastChangeSeq);

  if (snapshotChangeSeq > state.snapshotChangeSeq) {
    state.snapshotChangeSeq = snapshotChangeSeq;
  }
}

function clearTimer(state: ConversationSyncState) {
  clearTimeout(state.timer);
  state.timer = undefined;
}

/** Планирует синхронизацию, если таймер ещё не установлен. */
function scheduleSync(
  state: ConversationSyncState,
  delay: number,
  synchronize: (state: ConversationSyncState) => Promise<void>,
) {
  if (state.timer !== undefined) {
    return;
  }

  state.timer = setTimeout(() => {
    state.timer = undefined;

    void synchronize(state);
  }, delay);
}

/** Приостанавливает синхронизацию, сохраняя курсор. */
function pauseSync(state: ConversationSyncState) {
  clearTimer(state);

  state.operation = undefined;
  state.needsSync = true;
}

export {
  createConversationSyncState,
  updateSyncSnapshot,
  clearTimer,
  scheduleSync,
  pauseSync,
};

export type { ConversationSyncState };
