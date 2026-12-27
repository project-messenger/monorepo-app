import { useState } from "react";

import { useSession, type DirectMessageUser } from "@/shared/api";

import { isConversationAccessError } from "@/entities/conversation";
import { useMessageHistory } from "../model/queries/use-message-history";
import { DirectMessageBody } from "./body/direct-message-body";
import { DirectMessagePanel } from "./body/direct-message-panel";
import { ThreadConversation } from "./thread/thread-conversation";

type DirectMessageConversationProps = {
  workspaceId: string;
  conversationId: string;
  otherUser: DirectMessageUser;
};

/** Общая область основной переписки и ветки обсуждения. */
function DirectMessageConversation(props: DirectMessageConversationProps) {
  const { workspaceId, conversationId, otherUser } = props;

  const [openThreadId, setOpenThreadId] = useState<string | null>(null);

  const sessionQuery = useSession();
  const currentUser = sessionQuery.data;

  const historyQuery = useMessageHistory(
    workspaceId,
    conversationId,
    !!currentUser,
  );

  const hasAccessError = isConversationAccessError(historyQuery.error);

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
          <ThreadConversation
            key={threadRoot.id}
            workspaceId={workspaceId}
            conversationId={conversationId}
            threadRoot={threadRoot}
            currentUser={currentUser}
            otherUser={otherUser}
            onClose={() => setOpenThreadId(null)}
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
