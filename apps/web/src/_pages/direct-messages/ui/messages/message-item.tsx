import { cva } from "class-variance-authority";
import { AtSignIcon, CheckIcon, CornerDownRightIcon } from "lucide-react";

import type { Message } from "@/shared/api";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import { UserIdentity } from "../user-identity/user-identity";
import { formatReplyCount } from "../../lib/format-reply-count";

const messageItemVariants = cva("min-w-0 rounded-sm", {
  variants: {
    variant: {
      message: "",
      "incoming-message": "mr-auto w-fit max-w-[80%]",
      "outgoing-message": "ml-auto w-fit max-w-[80%]",
    },
    selected: {
      true: "bg-muted",
      false: "",
    },
  },
  defaultVariants: {
    variant: "message",
    selected: false,
  },
});
const messageTimeFormatter = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

type MessageItemProps = {
  variant?: "message" | "incoming-message" | "outgoing-message";
  authorName: string;
  message: Pick<Message, "text" | "createdAt">;
  isEdited?: boolean;
  isMentioned?: boolean;
  reactionCount?: number;
  replyCount?: number;
  isThreadSelected?: boolean;
};

/** Карточка отдельного сообщения. */
function MessageItem(props: MessageItemProps) {
  const {
    variant = "message",
    authorName,
    message,
    isEdited = false,
    isMentioned = false,
    reactionCount = 0,
    replyCount = 0,
    isThreadSelected = false,
  } = props;

  return (
    <article
      className={messageItemVariants({
        variant,
        selected: isThreadSelected,
      })}
    >
      <UserIdentity
        name={authorName}
        variant={variant}
        meta={
          <div className="flex items-center gap-1 text-caption-small text-muted-foreground">
            <time dateTime={message.createdAt}>
              {messageTimeFormatter.format(new Date(message.createdAt))}
            </time>

            {isEdited && <span>· изменено</span>}
          </div>
        }
      >
        {isMentioned && (
          <Badge className="mt-2 h-6 rounded-sm bg-accent text-accent-foreground">
            <AtSignIcon aria-hidden />
            Упоминание вас
          </Badge>
        )}

        <Typography
          as="p"
          variant="body"
          className="mt-2 wrap-break-word whitespace-pre-wrap"
        >
          {message.text}
        </Typography>

        {(reactionCount > 0 || replyCount > 0) && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {reactionCount > 0 && (
              <Badge
                variant="secondary"
                className="h-6 rounded-sm bg-muted text-primary"
              >
                <CheckIcon aria-hidden />
                {reactionCount}
              </Badge>
            )}

            {replyCount > 0 && (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="px-0"
                disabled
              >
                <CornerDownRightIcon aria-hidden />
                {formatReplyCount(replyCount)} · Открыть ветку
              </Button>
            )}
          </div>
        )}
      </UserIdentity>
    </article>
  );
}

export { MessageItem };
