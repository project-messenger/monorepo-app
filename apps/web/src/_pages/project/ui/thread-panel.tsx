"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { Message } from "@app/shared";

import { useConversationsControllerFindReplies } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { channelMessagesErrorMessage, MESSAGES_TEXTS } from "../model/messages";
import { MessageComposer } from "./message-composer";
import { MessageItem } from "./message-item";

type ThreadPanelProps = {
  channelId: string;
  root: Message;
  currentUserId?: string;
  onClose: () => void;
};

function ThreadPanel(props: ThreadPanelProps) {
  const { channelId, root, currentUserId, onClose } = props;
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = `thread-title-${root.id}`;
  const repliesQuery = useConversationsControllerFindReplies(
    channelId,
    root.id,
    { limit: 100 },
  );
  const replies = repliesQuery.data?.messages ?? [];

  useEffect(() => {
    panelRef.current?.focus();
    const rootId = root.id;
    return () => {
      const trigger = document.getElementById(`thread-open-${rootId}`);
      trigger?.focus();
    };
  }, [root.id]);

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="region"
      aria-labelledby={titleId}
      className="outline-none"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <Typography as="h3" id={titleId} variant="heading-subsection">
            {MESSAGES_TEXTS.threadTitle}
          </Typography>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={MESSAGES_TEXTS.threadClose}
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <MessageItem
            message={root}
            currentUserId={currentUserId}
            showThreadAction={false}
          />

          {repliesQuery.isPending && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Spinner />
              <Typography as="p" variant="body-small">
                {MESSAGES_TEXTS.threadLoading}
              </Typography>
            </div>
          )}
          {repliesQuery.isError && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-col items-start gap-2">
                <span>
                  {MESSAGES_TEXTS.threadError}:{" "}
                  {channelMessagesErrorMessage(repliesQuery.error)}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void repliesQuery.refetch()}
                >
                  {MESSAGES_TEXTS.messagesRetry}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {repliesQuery.data?.hasMore && (
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {MESSAGES_TEXTS.threadOldRepliesNote}
            </Typography>
          )}
          {repliesQuery.isSuccess && replies.length === 0 && (
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {MESSAGES_TEXTS.threadEmpty}
            </Typography>
          )}
          {replies.length > 0 && (
            <ul className="flex flex-col gap-2">
              {replies.map((reply) => (
                <li key={reply.id}>
                  <MessageItem
                    message={reply}
                    currentUserId={currentUserId}
                    showThreadAction={false}
                  />
                </li>
              ))}
            </ul>
          )}

          <MessageComposer
            conversationId={channelId}
            parentId={root.id}
            inputId={`thread-reply-${root.id}`}
            label={MESSAGES_TEXTS.replyComposerLabel}
            placeholder={MESSAGES_TEXTS.replyComposerPlaceholder}
          />
        </CardContent>
      </Card>
    </div>
  );
}

export { ThreadPanel };
export type { ThreadPanelProps };
