import type { Message } from "@app/shared";

import type { MessageHistoryData } from "../message-history-cache";

import {
  createThreadSummaryState,
  updateThreadSummary,
  type ThreadSummaryState,
} from "./thread-summary";

/** Актуализирует сводки корневых сообщений в загруженной истории. */
function updateThreadSummaries(
  previousHistory: MessageHistoryData,
  mergedHistory: MessageHistoryData,
  incomingMessages: readonly Message[],
): MessageHistoryData {
  const latestPage = mergedHistory.pages[0];

  if (!latestPage) {
    return mergedHistory;
  }

  const pendingParents = new Map(
    Object.entries(latestPage.pendingThreadSummaryParents ?? {}),
  );

  let pendingParentsChanged = false;

  const repliesByParent = new Map<string, Message[]>();

  for (const message of incomingMessages) {
    if (message.parentId === null) {
      continue;
    }

    const replies = repliesByParent.get(message.parentId) ?? [];

    replies.push(message);
    repliesByParent.set(message.parentId, replies);
  }

  let hasChanges = false;

  const pages = mergedHistory.pages.map((page, index) => {
    const previousPage = previousHistory.pages[index];

    if (
      page === previousPage &&
      repliesByParent.size === 0 &&
      pendingParents.size === 0
    ) {
      return page;
    }

    let summaryStates = page.threadSummaryStates;
    let needsRefresh = page.threadSummaryNeedsRefresh ?? false;
    let pageChanged = false;

    function setSummaryState(rootId: string, state: ThreadSummaryState | null) {
      summaryStates = {
        ...summaryStates,
        [rootId]: state,
      };

      pageChanged = true;
    }

    const messages = page.messages.map((message) => {
      if (message.parentId !== null || message.kind === "system") {
        return message;
      }

      const previousRoot = previousPage.messages.find(
        (item) => item.id === message.id,
      );

      // Обновление корня не должно затирать уже учтённые ответы.
      const root =
        previousRoot && previousRoot !== message
          ? {
              ...message,
              replyCount: previousRoot.replyCount,
              lastReplyAt: previousRoot.lastReplyAt,
              replyParticipantIds: previousRoot.replyParticipantIds,
            }
          : message;

      if (root !== message) {
        pageChanged = true;
      }

      const replies = repliesByParent.get(root.id) ?? [];

      repliesByParent.delete(root.id);

      let state = summaryStates?.[root.id];

      const pendingSeq = pendingParents.get(root.id);

      if (pendingSeq !== undefined) {
        pendingParents.delete(root.id);
        pendingParentsChanged = true;

        const snapshotChangeSeq =
          state?.snapshotChangeSeq ??
          (previousRoot ? previousPage.lastChangeSeq : root.seq);

        if (BigInt(pendingSeq) > BigInt(snapshotChangeSeq)) {
          state = null;

          setSummaryState(root.id, state);
        }
      }

      if (state === undefined) {
        if (!previousRoot) {
          state =
            root.replyCount === 0 &&
            BigInt(root.seq) > BigInt(previousPage.lastChangeSeq)
              ? createThreadSummaryState(root, root.seq)
              : null;

          setSummaryState(root.id, state);
        } else if (replies.length > 0) {
          state = createThreadSummaryState(
            previousRoot,
            previousPage.lastChangeSeq,
          );
        }
      }

      // У полученной через WebSocket сводки нет границы снимка.
      if (state === null) {
        if (!needsRefresh) {
          needsRefresh = true;
          pageChanged = true;
        }

        return root;
      }

      if (!state || replies.length === 0) {
        return root;
      }

      const result = updateThreadSummary(state, replies);

      if (result.needsRefresh && !needsRefresh) {
        needsRefresh = true;
        pageChanged = true;
      }

      if (result.state === state) {
        return root;
      }

      setSummaryState(root.id, result.state);

      return {
        ...root,
        ...result.summary,
      };
    });

    if (!pageChanged) {
      return page;
    }

    hasChanges = true;

    return {
      ...page,
      messages,
      threadSummaryStates: summaryStates,
      threadSummaryNeedsRefresh: needsRefresh,
    };
  });

  for (const [parentId, replies] of repliesByParent) {
    for (const reply of replies) {
      if (BigInt(reply.seq) <= BigInt(latestPage.lastChangeSeq)) {
        continue;
      }

      const previousSeq = pendingParents.get(parentId);

      if (
        previousSeq === undefined ||
        BigInt(reply.seq) > BigInt(previousSeq)
      ) {
        pendingParents.set(parentId, reply.seq);
        pendingParentsChanged = true;
      }
    }
  }

  if (pendingParentsChanged) {
    pages[0] = {
      ...pages[0],
      pendingThreadSummaryParents: Object.fromEntries(pendingParents),
    };

    hasChanges = true;
  }

  return hasChanges ? { ...mergedHistory, pages } : mergedHistory;
}

export { updateThreadSummaries };
