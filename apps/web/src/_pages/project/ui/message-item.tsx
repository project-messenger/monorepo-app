"use client";

import { cva } from "class-variance-authority";
import { GitPullRequest } from "lucide-react";
import type { Message } from "@app/shared";

import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import {
  formatMessageTime,
  messageAuthorLabel,
  MESSAGES_TEXTS,
  threadActionLabel,
} from "../model/messages";

const messageItemVariants = cva(
  "flex flex-col gap-1.5 rounded-lg border px-3 py-2.5",
  {
    variants: {
      kind: {
        user: "border-border bg-card text-card-foreground",
        system:
          "items-start border-transparent bg-muted/50 text-muted-foreground",
        integration: "border-primary/40 bg-muted/30 text-card-foreground",
      },
    },
    defaultVariants: { kind: "user" },
  },
);

type MessageItemProps = {
  message: Message;
  currentUserId?: string;
  onOpenThread?: (message: Message) => void;
  showThreadAction?: boolean;
};

function MessageItem(props: MessageItemProps) {
  const {
    message,
    currentUserId,
    onOpenThread,
    showThreadAction = true,
  } = props;
  const isSystem = message.kind === "system";
  const isIntegration = message.kind === "integration";
  const author = messageAuthorLabel(message, currentUserId);
  const shouldShowThreadAction =
    showThreadAction &&
    onOpenThread !== undefined &&
    message.parentId === null &&
    !isSystem;
  const threadLabel =
    message.replyCount > 0
      ? MESSAGES_TEXTS.threadReplies(message.replyCount)
      : MESSAGES_TEXTS.threadOpen;

  return (
    <article className={messageItemVariants({ kind: message.kind })}>
      {!isSystem && (
        <div className="flex flex-wrap items-center gap-2">
          {isIntegration && (
            <Badge variant="secondary">
              <GitPullRequest aria-hidden />
              {MESSAGES_TEXTS.integrationAuthor}
            </Badge>
          )}
          {!isIntegration && (
            <Typography as="span" variant="body-small" className="font-medium">
              {author}
            </Typography>
          )}
          <time
            dateTime={message.createdAt}
            className="text-caption text-muted-foreground"
          >
            {formatMessageTime(message.createdAt)}
          </time>
        </div>
      )}
      <Typography
        as="p"
        variant={isSystem ? "body-small" : "body"}
        className="break-words whitespace-pre-wrap"
      >
        {message.text}
      </Typography>
      {shouldShowThreadAction && (
        <div className={cn("flex items-center gap-2 pt-0.5")}>
          <Button
            id={`thread-open-${message.id}`}
            type="button"
            variant="link"
            size="xs"
            aria-label={threadActionLabel(threadLabel, message.text)}
            onClick={() => onOpenThread(message)}
          >
            {threadLabel}
          </Button>
        </div>
      )}
    </article>
  );
}

export { MessageItem };
export type { MessageItemProps };
