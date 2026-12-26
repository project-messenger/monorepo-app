import type { DirectMessageUser, Message, User } from "@/shared/api";

import { buildMessageListEntries } from "../../lib/build-message-list-entries";
import { getMessageAuthorName } from "../../lib/get-message-author-name";
import { isMessageHistoryAccessError } from "../../model/errors/error-messages";
import { useThreadHistory } from "../../model/queries/use-thread-history";
import { MessageComposer } from "../message-composer/message-composer";
import { MessageItem } from "../messages/message-item/message-item";
import { MessageHistory } from "../messages/message-list/message-history";
import { ThreadPanel } from "./thread-panel";
import { ThreadRepliesSeparator } from "./thread-replies-separator";

type ThreadConversationProps = {
  conversationId: string;
  threadRoot: Message;
  currentUser: User;
  otherUser: DirectMessageUser;
  onClose: () => void;
};

/** Управление историей открытой ветки обсуждения. */
function ThreadConversation(props: ThreadConversationProps) {
  const { conversationId, threadRoot, currentUser, otherUser, onClose } = props;

  const historyQuery = useThreadHistory(conversationId, threadRoot.id);

  const entries = buildMessageListEntries(
    historyQuery.data?.pages ?? [],
    currentUser,
    otherUser,
    undefined,
    {
      parentId: threadRoot.id,
    },
  );

  const hasAccessError = isMessageHistoryAccessError(historyQuery.error);

  const rootAuthorName =
    threadRoot.kind === "integration"
      ? "Интеграция"
      : getMessageAuthorName(threadRoot.userId, currentUser, otherUser);

  return (
    <ThreadPanel
      onClose={onClose}
      history={
        <MessageHistory
          variant="thread"
          entries={entries}
          historyQuery={historyQuery}
          header={
            <>
              <MessageItem authorName={rootAuthorName} message={threadRoot} />

              <ThreadRepliesSeparator count={threadRoot.replyCount} />
            </>
          }
        />
      }
      composer={
        !hasAccessError && (
          <MessageComposer
            variant="thread"
            placeholder="Ответить в ветке…"
            disabled
          />
        )
      }
    />
  );
}

export { ThreadConversation };
