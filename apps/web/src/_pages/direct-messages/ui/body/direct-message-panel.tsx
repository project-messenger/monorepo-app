import type { ReactNode } from "react";

import { ApiError } from "@/shared/api";
import type { DirectMessageUser, useSession } from "@/shared/api";
import { Typography } from "@/shared/ui/typography";
import { Button } from "@/shared/ui/button";

import { MessageList } from "../messages/message-list/message-list";
import { MessageComposer } from "../message-composer/message-composer";
import { DirectMessageQueryError } from "../errors/direct-message-query-error";
import { buildMessageListEntries } from "../../lib/build-message-list-entries";
import type { useMessageHistory } from "../../model/queries/use-message-history";
import { DirectMessageConnectionStatus } from "./connection-status";
import { useDirectMessageComposer } from "../../model/composer/use-direct-message-composer";
import { DirectMessageSendError } from "../errors/direct-message-send-error";
import { getMessageSendError } from "../../model/errors/error-messages";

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

  const historyErrorStatus =
    historyQuery.error instanceof ApiError
      ? historyQuery.error.status
      : undefined;

  const hasAccessError =
    historyErrorStatus === 401 ||
    historyErrorStatus === 403 ||
    historyErrorStatus === 404;

  const isLoading =
    sessionQuery.isPending || (!!currentUser && historyQuery.isPending);

  let historyStatus: ReactNode = null;

  if (isLoading) {
    historyStatus = (
      <Typography role="status" className="text-muted-foreground">
        Загружаем сообщения…
      </Typography>
    );
  } else if (sessionQuery.isError && !currentUser) {
    historyStatus = (
      <DirectMessageQueryError
        title="Не удалось проверить сессию"
        error={sessionQuery.error}
        onRetry={() => void sessionQuery.refetch()}
        isRetrying={sessionQuery.isFetching}
      />
    );
  } else if (!currentUser) {
    historyStatus = (
      <Typography role="alert" className="text-muted-foreground">
        Необходимо войти в аккаунт.
      </Typography>
    );
  } else if (historyQuery.isError && (hasAccessError || entries.length === 0)) {
    historyStatus = (
      <DirectMessageQueryError
        title="Не удалось загрузить сообщения"
        error={historyQuery.error}
        onRetry={() => void historyQuery.refetch()}
        isRetrying={historyQuery.isFetching}
      />
    );
  } else if (entries.length === 0) {
    historyStatus = (
      <Typography role="status" className="text-muted-foreground">
        В этой переписке пока нет сообщений.
      </Typography>
    );
  }

  function handleLoadOlderMessages() {
    if (!historyQuery.hasNextPage || historyQuery.isFetching) {
      return;
    }

    void historyQuery.fetchNextPage({
      cancelRefetch: false,
    });
  }

  function handleStartReached() {
    if (!historyQuery.isError) {
      handleLoadOlderMessages();
    }
  }

  let olderMessagesStatus: ReactNode = null;

  if (historyQuery.isFetchingNextPage) {
    olderMessagesStatus = (
      <Typography role="status" className="text-muted-foreground">
        Загружаем более ранние сообщения…
      </Typography>
    );
  } else if (historyQuery.isFetchNextPageError) {
    olderMessagesStatus = (
      <DirectMessageQueryError
        title="Не удалось загрузить более ранние сообщения"
        error={historyQuery.error}
        onRetry={handleLoadOlderMessages}
        isRetrying={historyQuery.isFetching}
      />
    );
  } else if (historyQuery.hasNextPage) {
    olderMessagesStatus = (
      <Button
        type="button"
        variant="link"
        disabled={historyQuery.isFetching || historyQuery.isError}
        onClick={handleLoadOlderMessages}
      >
        Загрузить более ранние сообщения
      </Button>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 rounded-sm bg-surface p-6 text-surface-foreground">
      {historyStatus !== null ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
          {historyStatus}
        </div>
      ) : (
        <>
          <MessageList
            entries={entries}
            startAtBottom
            onStartReached={handleStartReached}
            header={olderMessagesStatus}
          />

          {historyQuery.isError && !historyQuery.isFetchNextPageError && (
            <DirectMessageQueryError
              title="Не удалось обновить сообщения"
              error={historyQuery.error}
              onRetry={() => void historyQuery.refetch()}
              isRetrying={historyQuery.isFetching}
            />
          )}
        </>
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
