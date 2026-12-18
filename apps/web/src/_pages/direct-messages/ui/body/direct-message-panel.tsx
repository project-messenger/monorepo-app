import { MessageList } from "../messages/message-list";
import { TypingIndicator } from "./typing-indicator";
import { MessageComposer } from "../message-composer/message-composer";
import { DIRECT_MESSAGE_DEMO_ENTRIES } from "../../config/demo-messages";

type DirectMessagePanelProps = {
  otherUserName: string;
};

/** Основная панель личной переписки. */
function DirectMessagePanel(props: DirectMessagePanelProps) {
  const { otherUserName } = props;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 rounded-sm bg-surface p-6 text-surface-foreground">
      <MessageList entries={DIRECT_MESSAGE_DEMO_ENTRIES} />
      <TypingIndicator name={otherUserName} />
      <MessageComposer placeholder="Сообщение…" />
    </div>
  );
}

export { DirectMessagePanel };
