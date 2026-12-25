import { useState } from "react";

import { ApiError, useSession, type DirectMessageUser } from "@/shared/api";

import { getMessageAuthorName } from "../lib/get-message-author-name";
import { useMessageHistory } from "../model/queries/use-message-history";
import { DirectMessageBody } from "./body/direct-message-body";
import { DirectMessagePanel } from "./body/direct-message-panel";
import { ThreadPanel } from "./thread/thread-panel";

type DirectMessageConversationProps = {
  conversationId: string;
  otherUser: DirectMessageUser;
};

/** Общая область основной переписки и ветки обсуждения. */
function DirectMessageConversation(props: DirectMessageConversationProps) {
  const { conversationId, otherUser } = props;

  const [openThreadId, setOpenThreadId] = useState<string | null>(null);

  const sessionQuery = useSession();
  const currentUser = sessionQuery.data;

  const historyQuery = useMessageHistory(conversationId, !!currentUser);

  const hasAccessError =
    historyQuery.error instanceof ApiError &&
    [401, 403, 404].includes(historyQuery.error.status);

  const threadRoot =
    openThreadId !== null && currentUser && !hasAccessError
      ? historyQuery.data?.pages
          .flatMap((page) => page.messages)
          .find(
            (message) =>
              message.id === openThreadId &&
              message.parentId === null &&
              (message.kind === "user" || message.kind === "integration"),
          )
      : undefined;

  return (
    <DirectMessageBody
      thread={
        threadRoot && currentUser ? (
          <ThreadPanel
            key={threadRoot.id}
            entries={[
              {
                type: "message",
                id: threadRoot.id,
                item: {
                  authorName:
                    threadRoot.kind === "integration"
                      ? "Интеграция"
                      : getMessageAuthorName(
                          threadRoot.userId,
                          currentUser,
                          otherUser,
                        ),
                  message: threadRoot,
                },
              },
              {
                type: "thread-replies",
                id: `thread-replies-${threadRoot.id}`,
                count: threadRoot.replyCount,
              },
            ]}
            onClose={() => setOpenThreadId(null)}
            composerDisabled
          />
        ) : undefined
      }
    >
      <DirectMessagePanel
        conversationId={conversationId}
        otherUser={otherUser}
        sessionQuery={sessionQuery}
        historyQuery={historyQuery}
        openThreadId={openThreadId}
        onOpenThread={setOpenThreadId}
      />
    </DirectMessageBody>
  );
}

export { DirectMessageConversation };
