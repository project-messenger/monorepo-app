import type { ReactNode } from "react";

import type { DirectMessageUser, useSession } from "@/shared/api";
import { Typography } from "@/shared/ui/typography";

import { MessageHistory } from "../messages/message-list/message-history";
import { MessageComposer } from "../message-composer/message-composer";
import { DirectMessageQueryError } from "../errors/direct-message-query-error";
import { buildMessageListEntries } from "../../lib/build-message-list-entries";
import type { useMessageHistory } from "../../model/queries/use-message-history";
import { DirectMessageConnectionStatus } from "./connection-status";
import { useDirectMessageComposer } from "../../model/composer/direct-message-composer/use-direct-message-composer";
import { DirectMessageSendError } from "../errors/direct-message-send-error";
import {
  getMessageSendError,
  isMessageHistoryAccessError,
} from "../../model/errors/error-messages";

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

  const composer = useDirectMessageComposer(
    currentUser?.id,
    conversationId,
    otherUser.isMember,
    historyQuery.data?.pages,
  );

  const sendError =
    composer.sendState?.status === "sending"
      ? undefined
      : getMessageSendError(composer.sendState, !!composer.pendingMessage);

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

  const hasAccessError = isMessageHistoryAccessError(historyQuery.error);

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

      {currentUser && !hasAccessError && (
        <div className="flex flex-col gap-2">
          <DirectMessageConnectionStatus />

          {!otherUser.isMember && (
            <Typography variant="body-small" className="text-muted-foreground">
              Переписка доступна только для чтения.
            </Typography>
          )}

          {sendError && (
            <DirectMessageSendError
              message={sendError}
              pendingText={composer.pendingMessage?.payload.text}
              canRetry={composer.canRetry}
              onRetry={() => void composer.handleRetry()}
              canDiscard={composer.canDiscard}
              onDiscard={composer.handleDiscard}
            />
          )}

          <MessageComposer
            placeholder="Сообщение…"
            value={composer.draft}
            onValueChange={composer.handleDraftChange}
            onSend={() => void composer.handleSend()}
            canSend={composer.canSend}
            disabled={
              !composer.isReady || composer.isSending || !otherUser.isMember
            }
            isSending={composer.isSending}
            validationError={composer.validationError}
          />
        </div>
      )}
    </div>
  );
}

export { DirectMessagePanel };
