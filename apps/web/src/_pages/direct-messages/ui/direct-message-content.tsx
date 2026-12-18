"use client";

import { useState } from "react";

import { ApiError, useWorkspacesControllerFindMine } from "@/shared/api";
import { Typography } from "@/shared/ui/typography";

import { PAGE_TITLE } from "../config/page-title";
import { DIRECT_MESSAGE_UNAVAILABLE_MESSAGE } from "../model/error-messages";
import { useDirectMessage } from "../model/use-direct-message";
import { DirectMessageHeader } from "./header/direct-message-header";
import { DirectMessageBody } from "./body/direct-message-body";
import { DirectMessagePanel } from "./body/direct-message-panel";
import { DirectMessageQueryError } from "./errors/direct-message-query-error";
import { ThreadPanel } from "./thread/thread-panel";

type DirectMessageContentProps = {
  workspaceId: string;
  conversationId: string;
};

function DirectMessageContent(props: DirectMessageContentProps) {
  const { workspaceId, conversationId } = props;
  const [isThreadOpen, setIsThreadOpen] = useState(true);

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

  return (
    <div className="flex min-h-0 flex-col lg:h-svh">
      {canShowConversation ? (
        <>
          <DirectMessageHeader
            workspaceName={workspace?.name}
            otherUser={conversation.otherUser}
          />

          <DirectMessageBody>
            <DirectMessagePanel
              key={conversation.id}
              conversationId={conversation.id}
              otherUser={conversation.otherUser}
            />

            {isThreadOpen && (
              <ThreadPanel onClose={() => setIsThreadOpen(false)} />
            )}
          </DirectMessageBody>
        </>
      ) : (
        <>
          <div className="border-b border-border-subtle bg-card p-6">
            <Typography as="h1">{PAGE_TITLE}</Typography>
          </div>

          <DirectMessageBody>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center rounded-sm bg-surface p-6">
              {conversationQuery.isPending ? (
                <Typography role="status" className="text-muted-foreground">
                  Загружаем переписку…
                </Typography>
              ) : conversationQuery.isError ? (
                <DirectMessageQueryError
                  title="Не удалось открыть переписку"
                  error={conversationQuery.error}
                  onRetry={() => void conversationQuery.refetch()}
                  isRetrying={conversationQuery.isFetching}
                />
              ) : (
                <Typography role="status" className="text-muted-foreground">
                  {DIRECT_MESSAGE_UNAVAILABLE_MESSAGE}
                </Typography>
              )}
            </div>
          </DirectMessageBody>
        </>
      )}
    </div>
  );
}

export { DirectMessageContent };
