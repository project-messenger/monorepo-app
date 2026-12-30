import { useState, type ComponentProps, type ReactNode } from "react";
import { Virtuoso } from "react-virtuoso";

import { DateSeparator } from "./date-separator";
import { MessageItem } from "../message-item/message-item";
import { UnreadMessageSeparator } from "./unread-message-separator";
import { ThreadRepliesSeparator } from "../../thread/thread-replies-separator";
import { INITIAL_MESSAGE_LIST_INDEX } from "../../../config/message-list";
import { TooltipProvider } from "@/shared/ui/tooltip";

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

/** Верхняя область списка для состояния подгрузки истории. */
function MessageListHeader(props: { context: ReactNode }) {
  const { context } = props;

  if (!context) {
    return null;
  }

  return <div className="flex justify-center pr-3 pb-6">{context}</div>;
}
type MessageListProps = {
  entries?: MessageListEntry[];
  startAtBottom?: boolean;
  onStartReached?: () => void;
  header?: ReactNode;
};

/** Отображает отдельный элемент истории сообщений. */
function renderMessageListEntry(entry: MessageListEntry) {
  switch (entry.type) {
    case "message":
      return <MessageItem {...entry.item} />;

    case "date":
      return <DateSeparator label={entry.label} />;

    case "unread":
      return <UnreadMessageSeparator />;

    case "thread-replies":
      return <ThreadRepliesSeparator count={entry.count} />;
  }
}

/** Прокручиваемая область истории сообщений. */
function MessageList(props: MessageListProps) {
  const { entries = [], startAtBottom = false, onStartReached, header } = props;

  const firstMessageId = entries.find((entry) => entry.type === "message")?.id;

  const [anchorId, setAnchorId] = useState(firstMessageId);

  const anchorIndex = entries.findIndex(
    (entry) => entry.type === "message" && entry.id === anchorId,
  );

  if (anchorIndex === -1 && anchorId !== firstMessageId) {
    setAnchorId(firstMessageId);
  }

  const firstItemIndex = Math.max(
    1,
    INITIAL_MESSAGE_LIST_INDEX - Math.max(0, anchorIndex),
  );

  return (
    <TooltipProvider>
      <Virtuoso
        key={anchorId}
        className="min-h-0 min-w-0 flex-1 scrollbar-thin scrollbar-thumb-muted-foreground scrollbar-track-transparent"
        data={entries}
        firstItemIndex={firstItemIndex}
        initialTopMostItemIndex={
          startAtBottom && entries.length > 0
            ? { index: entries.length - 1, align: "end" }
            : 0
        }
        followOutput
        startReached={onStartReached}
        components={{ Header: MessageListHeader }}
        context={header}
        computeItemKey={(_, entry) => entry.id}
        itemContent={(_, entry) => (
          <div
            className={
              entry.id !== entries[entries.length - 1]?.id
                ? "pr-3 pb-6"
                : "pr-3"
            }
          >
            {renderMessageListEntry(entry)}
          </div>
        )}
      />
    </TooltipProvider>
  );
}

export { MessageList, type MessageListEntry };
