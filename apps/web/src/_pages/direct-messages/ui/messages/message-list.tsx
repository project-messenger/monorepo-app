import type { ComponentProps } from "react";

import { DateSeparator } from "./date-separator";
import { MessageItem } from "./message-item";
import { UnreadMessageSeparator } from "./unread-message-separator";
import { ThreadRepliesSeparator } from "../thread/thread-replies-separator";

type MessageListEntry =
  | {
      type: "message";
      id: string;
      item: ComponentProps<typeof MessageItem>;
    }
  | {
      type: "date";
      id: string;
      label: string;
    }
  | {
      type: "unread";
      id: string;
    }
  | {
      type: "thread-replies";
      id: string;
      count: number;
    };

type MessageListProps = {
  entries?: MessageListEntry[];
};

/** Прокручиваемая область истории сообщений. */
function MessageList(props: MessageListProps) {
  const { entries = [] } = props;

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="flex flex-col gap-6">
        {entries.map((entry) => {
          switch (entry.type) {
            case "message":
              return <MessageItem key={entry.id} {...entry.item} />;
            case "date":
              return <DateSeparator key={entry.id} label={entry.label} />;
            case "unread":
              return <UnreadMessageSeparator key={entry.id} />;
            case "thread-replies":
              return (
                <ThreadRepliesSeparator key={entry.id} count={entry.count} />
              );
          }
        })}
      </div>
    </div>
  );
}

export { MessageList, type MessageListEntry };
