import type { ReactNode } from "react";

import type { DirectMessageUser, useSession } from "@/shared/api";
import { Typography } from "@/shared/ui/typography";

import { buildMessageListEntries } from "../../lib/build-message-list-entries";
import { useDirectMessageComposer } from "../../model/composer/direct-message-composer/use-direct-message-composer";
import type { useMessageHistory } from "../../model/queries/use-message-history";
import { DirectMessageQueryError } from "../errors/direct-message-query-error";
import { MessageComposerSection } from "../message-composer/message-composer-section";
import { MessageHistory } from "../messages/message-list/message-history";
import {
  isConversationAccessError,
  useTypingUsers,
} from "@/entities/conversation";
import { TypingIndicator } from "./typing-indicator";

type DirectMessagePanelProps = {
  conversationId: string;
  otherUser: DirectMessageUser;
  sessionQuery: ReturnType<typeof useSession>;
  historyQuery: ReturnType<typeof useMessageHistory>;
  openThreadId: string | null;
  onOpenThread: (messageId: string) => void;
};

/** Основная панель личной переписки. */
function DirectMessagePanel(props: DirectMessagePanelProps) {
  const {
    conversationId,
    otherUser,
    sessionQuery,
    historyQuery,
    openThreadId,
    onOpenThread,
  } = props;

  const currentUser = sessionQuery.data;
  const hasAccessError = isConversationAccessError(historyQuery.error);
  const canWrite = otherUser.isMember && !hasAccessError;

  const composer = useDirectMessageComposer(
    currentUser?.id,
    conversationId,
    canWrite,
    historyQuery.data?.pages,
  );

  const typingUsers = useTypingUsers({
    conversationId,
    enabled: !!currentUser && canWrite,
  });

  const isOtherUserTyping = typingUsers?.includes(otherUser.id) ?? false;

  const entries =
    currentUser && historyQuery.data
      ? buildMessageListEntries(
          historyQuery.data.pages,
          currentUser,
          otherUser,
          undefined,
          {
            openThreadId,
            onOpenThread,
          },
        )
      : [];

  let sessionStatus: ReactNode = null;

  if (sessionQuery.isPending) {
    sessionStatus = (
      <Typography role="status" className="text-muted-foreground">
        Загружаем сообщения…
      </Typography>
    );
  } else if (sessionQuery.isError && !currentUser) {
    sessionStatus = (
      <DirectMessageQueryError
        title="Не удалось проверить сессию"
        error={sessionQuery.error}
        onRetry={() => void sessionQuery.refetch()}
        isRetrying={sessionQuery.isFetching}
      />
    );
  } else if (!currentUser) {
    sessionStatus = (
      <Typography role="alert" className="text-muted-foreground">
        Необходимо войти в аккаунт.
      </Typography>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 rounded-sm bg-surface p-6 text-surface-foreground">
      {sessionStatus !== null ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
          {sessionStatus}
        </div>
      ) : (
        <MessageHistory entries={entries} historyQuery={historyQuery} />
      )}

      {isOtherUserTyping && <TypingIndicator name={otherUser.name} />}
      {currentUser && !hasAccessError && (
        <MessageComposerSection composer={composer} canWrite={canWrite} />
      )}
    </div>
  );
}

export { DirectMessagePanel };
