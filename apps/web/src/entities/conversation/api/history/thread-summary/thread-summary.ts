import type { Message, Seq } from "@app/shared";

type ThreadSummary = Pick<
  Message,
  "replyCount" | "lastReplyAt" | "replyParticipantIds"
>;

type ThreadReply = Pick<
  Message,
  "id" | "seq" | "createdAt" | "userId" | "kind"
>;

type ThreadSummaryState = {
  rootId: string;
  conversationId: string;
  snapshotChangeSeq: Seq;
  snapshot: ThreadSummary;
  replies: ThreadReply[];
};

type ThreadSummaryResult = {
  state: ThreadSummaryState;
  summary: ThreadSummary;
  needsRefresh: boolean;
};

/** Создаёт состояние сводки на основании серверного снимка. */
function createThreadSummaryState(
  root: Message,
  snapshotChangeSeq: Seq,
): ThreadSummaryState {
  return {
    rootId: root.id,
    conversationId: root.conversationId,
    snapshotChangeSeq,
    snapshot: {
      replyCount: root.replyCount,
      lastReplyAt: root.lastReplyAt,
      replyParticipantIds: [...root.replyParticipantIds],
    },
    replies: [],
  };
}

/** Сравнивает ответы от нового к старому. */
function compareLatestReplies(first: ThreadReply, second: ThreadReply): number {
  const byTime = Date.parse(second.createdAt) - Date.parse(first.createdAt);

  if (byTime !== 0) {
    return byTime;
  }

  const firstSeq = BigInt(first.seq);
  const secondSeq = BigInt(second.seq);

  if (firstSeq === secondSeq) {
    return 0;
  }

  return firstSeq > secondSeq ? -1 : 1;
}

/** Учитывает новые ответы и вычисляет актуальную сводку. */
function updateThreadSummary(
  state: ThreadSummaryState,
  incomingMessages: readonly Message[],
): ThreadSummaryResult {
  const repliesById = new Map(state.replies.map((reply) => [reply.id, reply]));

  for (const message of incomingMessages) {
    if (
      message.conversationId !== state.conversationId ||
      message.parentId !== state.rootId ||
      BigInt(message.seq) <= BigInt(state.snapshotChangeSeq) ||
      repliesById.has(message.id)
    ) {
      continue;
    }

    repliesById.set(message.id, {
      id: message.id,
      seq: message.seq,
      createdAt: message.createdAt,
      userId: message.userId,
      kind: message.kind,
    });
  }

  const updatedState =
    repliesById.size === state.replies.length
      ? state
      : {
          ...state,
          replies: [...repliesById.values()],
        };

  const sortedReplies = [...updatedState.replies].sort(compareLatestReplies);

  const snapshotTime =
    state.snapshot.lastReplyAt === null
      ? Number.NEGATIVE_INFINITY
      : Date.parse(state.snapshot.lastReplyAt);

  const latestReply = sortedReplies[0];

  const lastReplyAt =
    latestReply && Date.parse(latestReply.createdAt) > snapshotTime
      ? latestReply.createdAt
      : state.snapshot.lastReplyAt;

  const newerParticipantIds: string[] = [];
  const olderParticipantIds: string[] = [];

  for (const reply of sortedReplies) {
    if (reply.kind !== "user" || reply.userId === null) {
      continue;
    }

    if (Date.parse(reply.createdAt) >= snapshotTime) {
      newerParticipantIds.push(reply.userId);
    } else {
      olderParticipantIds.push(reply.userId);
    }
  }

  return {
    state: updatedState,
    summary: {
      replyCount: state.snapshot.replyCount + updatedState.replies.length,
      lastReplyAt,
      replyParticipantIds: [
        ...new Set([
          ...newerParticipantIds,
          ...state.snapshot.replyParticipantIds,
          ...olderParticipantIds,
        ]),
      ],
    },
    needsRefresh: olderParticipantIds.length > 0,
  };
}

export { createThreadSummaryState, updateThreadSummary };

export type { ThreadSummaryState };
