import type { Seq } from "@app/shared";

type MessageSyncCursor = {
  lastChangeSeq: bigint;
  pendingChangeSeqs: Set<bigint>;
};

/** Создаёт курсор на основании подтверждённого серверного снимка. */
function createMessageSyncCursor(lastChangeSeq: Seq): MessageSyncCursor {
  return {
    lastChangeSeq: BigInt(lastChangeSeq),
    pendingChangeSeqs: new Set(),
  };
}

/** Продвигает курсор по уже полученным изменениям без пропусков. */
function advanceCursor(cursor: MessageSyncCursor): void {
  const step = BigInt(1);

  while (cursor.pendingChangeSeqs.delete(cursor.lastChangeSeq + step)) {
    cursor.lastChangeSeq += step;
  }
}

/** Учитывает очередное изменение, полученное через WebSocket. */
function registerMessageChange(
  cursor: MessageSyncCursor,
  changeSeq: Seq,
): void {
  const sequence = BigInt(changeSeq);

  if (sequence <= cursor.lastChangeSeq) {
    return;
  }

  cursor.pendingChangeSeqs.add(sequence);

  advanceCursor(cursor);
}

/** Подтверждает изменения до номера серверного снимка. */
function confirmMessageChanges(
  cursor: MessageSyncCursor,
  lastChangeSeq: Seq,
): void {
  const sequence = BigInt(lastChangeSeq);

  if (sequence <= cursor.lastChangeSeq) {
    return;
  }

  cursor.lastChangeSeq = sequence;

  for (const pendingSequence of cursor.pendingChangeSeqs) {
    if (pendingSequence <= sequence) {
      cursor.pendingChangeSeqs.delete(pendingSequence);
    }
  }

  advanceCursor(cursor);
}

export {
  createMessageSyncCursor,
  registerMessageChange,
  confirmMessageChanges,
};

export type { MessageSyncCursor };
