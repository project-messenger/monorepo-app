import type { DirectMessageUser, Message, User } from "@/shared/api";

import { buildMessageListEntries } from "../../lib/build-message-list-entries";
import { getMessageAuthorName } from "../../lib/get-message-author-name";
import { useDirectMessageComposer } from "../../model/composer/direct-message-composer/use-direct-message-composer";
import {
  isConversationAccessError,
  useTypingUsers,
} from "@/entities/conversation";
import { useThreadHistory } from "../../model/queries/use-thread-history";
import { MessageComposerSection } from "../message-composer/message-composer-section";
import { MessageItem } from "../messages/message-item/message-item";
import { MessageHistory } from "../messages/message-list/message-history";
import { ThreadPanel } from "./thread-panel";
import { ThreadRepliesSeparator } from "./thread-replies-separator";
import { TypingIndicator } from "../body/typing-indicator";

type ThreadConversationProps = {
  workspaceId: string;
  conversationId: string;
  threadRoot: Message;
  currentUser: User;
  otherUser: DirectMessageUser;
  onClose: () => void;
};

/** Управляет историей и отправкой ответов открытой ветки. */
function ThreadConversation(props: ThreadConversationProps) {
  const {
    workspaceId,
    conversationId,
    threadRoot,
    currentUser,
    otherUser,
    onClose,
  } = props;

  const historyQuery = useThreadHistory(
    workspaceId,
    conversationId,
    threadRoot.id,
  );

  const entries = buildMessageListEntries(
    historyQuery.data?.pages ?? [],
    currentUser,
    otherUser,
    undefined,
    {
      parentId: threadRoot.id,
    },
  );

  const hasAccessError = isConversationAccessError(historyQuery.error);

  const canWrite =
    otherUser.isMember && !hasAccessError && threadRoot.deletedAt === null;

  const composer = useDirectMessageComposer(
    currentUser.id,
    conversationId,
    canWrite,
    historyQuery.data?.pages,
    threadRoot.id,
  );

  const typingUsers = useTypingUsers({
    conversationId,
    parentId: threadRoot.id,
    enabled: canWrite,
  });

  const isOtherUserTyping = typingUsers?.includes(otherUser.id) ?? false;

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
          <>
            {isOtherUserTyping && <TypingIndicator name={otherUser.name} />}

            <MessageComposerSection
              variant="thread"
              composer={composer}
              canWrite={canWrite}
              readOnlyMessage={
                threadRoot.deletedAt !== null
                  ? "На удалённое сообщение нельзя ответить."
                  : undefined
              }
            />
          </>
        )
      }
    />
  );
}

export { ThreadConversation };
