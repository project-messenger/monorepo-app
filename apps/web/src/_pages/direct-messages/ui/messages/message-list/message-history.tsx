import type { ReactNode } from "react";

import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import { isConversationAccessError } from "@/entities/conversation";
import type { useConversationHistory } from "../../../model/queries/use-conversation-history";
import { DirectMessageQueryError } from "../../errors/direct-message-query-error";
import { MessageList, type MessageListEntry } from "./message-list";

type MessageHistoryProps = {
  entries: MessageListEntry[];
  historyQuery: ReturnType<typeof useConversationHistory>;
  variant?: "conversation" | "thread";
  header?: ReactNode;
};

/** Отображение истории переписки или ветки с загрузкой и пагинацией. */
function MessageHistory(props: MessageHistoryProps) {
  const { entries, historyQuery, variant = "conversation", header } = props;

  const isThread = variant === "thread";
  const messageLabel = isThread ? "ответы" : "сообщения";

  const hasAccessError = isConversationAccessError(historyQuery.error);

  let historyStatus: ReactNode = null;

  if (historyQuery.isPending) {
    historyStatus = (
      <Typography role="status" className="text-muted-foreground">
        Загружаем {messageLabel}…
      </Typography>
    );
  } else if (hasAccessError || (historyQuery.isError && entries.length === 0)) {
    historyStatus = (
      <DirectMessageQueryError
        title={`Не удалось загрузить ${messageLabel}`}
        error={historyQuery.error}
        onRetry={() => void historyQuery.refetch()}
        isRetrying={historyQuery.isFetching}
        scope={variant}
      />
    );
  } else if (!isThread && entries.length === 0) {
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
        Загружаем более ранние {messageLabel}…
      </Typography>
    );
  } else if (historyQuery.isFetchNextPageError) {
    olderMessagesStatus = (
      <DirectMessageQueryError
        title={`Не удалось загрузить более ранние ${messageLabel}`}
        error={historyQuery.error}
        onRetry={handleLoadOlderMessages}
        isRetrying={historyQuery.isFetching}
        scope={variant}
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
        Загрузить более ранние {messageLabel}
      </Button>
    );
  }

  if (historyStatus !== null && (hasAccessError || !header)) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
        {historyStatus}
      </div>
    );
  }

  const listHeader = header ? (
    <div className="flex min-w-0 flex-1 flex-col gap-6">
      {header}

      {(historyStatus || olderMessagesStatus) && (
        <div className="flex justify-center">
          {historyStatus ?? olderMessagesStatus}
        </div>
      )}
    </div>
  ) : (
    olderMessagesStatus
  );

  return (
    <>
      <MessageList
        entries={entries}
        startAtBottom={!isThread}
        onStartReached={handleStartReached}
        header={listHeader}
      />

      {historyStatus === null &&
        historyQuery.isError &&
        !historyQuery.isFetchNextPageError && (
          <DirectMessageQueryError
            title={`Не удалось обновить ${messageLabel}`}
            error={historyQuery.error}
            onRetry={() => void historyQuery.refetch()}
            isRetrying={historyQuery.isFetching}
            scope={variant}
          />
        )}
    </>
  );
}

export { MessageHistory };
