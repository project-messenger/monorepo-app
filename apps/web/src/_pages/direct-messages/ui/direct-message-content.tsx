"use client";

import { useState, type ReactNode } from "react";

import { ApiError, useWorkspacesControllerFindMine } from "@/shared/api";
import { Typography } from "@/shared/ui/typography";

import { PAGE_TITLE } from "../config/page-title";
import { DIRECT_MESSAGE_UNAVAILABLE_MESSAGE } from "../model/errors/error-messages";
import { useDirectMessage } from "../model/queries/use-direct-message";
import { DirectMessageHeader } from "./header/direct-message-header";
import { DirectMessageBody } from "./body/direct-message-body";
import { DirectMessagePanel } from "./body/direct-message-panel";
import { ThreadPanel } from "./thread/thread-panel";
import { DirectMessageQueryError } from "./errors/direct-message-query-error";
import { useAvailableHeight } from "../model/layout/use-available-height";

type DirectMessageContentProps = {
  workspaceId: string;
  conversationId: string;
};

function DirectMessageContent(props: DirectMessageContentProps) {
  const { workspaceId, conversationId } = props;
  const [isThreadOpen, setIsThreadOpen] = useState(true);
  const { containerRef, height } = useAvailableHeight();

  const conversationQuery = useDirectMessage(workspaceId, conversationId);
  const conversation = conversationQuery.data;

  const hasAccessError =
    conversationQuery.error instanceof ApiError &&
    (conversationQuery.error.status === 401 ||
      conversationQuery.error.status === 404);

  const canShowConversation = !!conversation && !hasAccessError;

  const workspacesQuery = useWorkspacesControllerFindMine({
    query: {
      enabled: canShowConversation,
    },
  });

  const workspace = workspacesQuery.data?.find(
    (workspace) => workspace.id === workspaceId,
  );

  let conversationStatus: ReactNode;

  if (conversationQuery.isPending) {
    conversationStatus = (
      <Typography role="status" className="text-muted-foreground">
        Загружаем переписку…
      </Typography>
    );
  } else if (conversationQuery.isError) {
    conversationStatus = (
      <DirectMessageQueryError
        title="Не удалось открыть переписку"
        error={conversationQuery.error}
        onRetry={() => void conversationQuery.refetch()}
        isRetrying={conversationQuery.isFetching}
      />
    );
  } else {
    conversationStatus = (
      <Typography role="status" className="text-muted-foreground">
        {DIRECT_MESSAGE_UNAVAILABLE_MESSAGE}
      </Typography>
    );
  }

  return (
    <div
      ref={containerRef}
      style={{ height }}
      className="flex min-h-0 min-w-0 flex-col"
    >
      {canShowConversation ? (
        <>
          <DirectMessageHeader
            workspaceName={workspace?.name}
            otherUser={conversation.otherUser}
          />

          <DirectMessageBody
            thread={
              isThreadOpen ? (
                <ThreadPanel onClose={() => setIsThreadOpen(false)} />
              ) : null
            }
          >
            <DirectMessagePanel
              key={conversation.id}
              conversationId={conversation.id}
              otherUser={conversation.otherUser}
            />
          </DirectMessageBody>
        </>
      ) : (
        <>
          <div className="border-b border-border-subtle bg-card p-6">
            <Typography as="h1">{PAGE_TITLE}</Typography>
          </div>

          <DirectMessageBody>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center rounded-sm bg-surface p-6">
              {conversationStatus}
            </div>
          </DirectMessageBody>
        </>
      )}
    </div>
  );
}

export { DirectMessageContent };
