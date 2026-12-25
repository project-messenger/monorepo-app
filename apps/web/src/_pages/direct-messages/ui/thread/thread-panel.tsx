import { MessageComposer } from "../message-composer/message-composer";
import { ThreadHeader } from "./thread-header";
import {
  MessageList,
  type MessageListEntry,
} from "../messages/message-list/message-list";

type ThreadPanelProps = {
  entries: MessageListEntry[];
  onClose: () => void;
  composerDisabled?: boolean;
};

/** Панель ветки обсуждения. */
function ThreadPanel(props: ThreadPanelProps) {
  const { entries, onClose, composerDisabled = false } = props;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 rounded-sm bg-surface p-6 text-surface-foreground">
      <ThreadHeader onClose={onClose} />

      <MessageList entries={entries} />

      <MessageComposer
        variant="thread"
        placeholder="Ответить в ветке…"
        disabled={composerDisabled}
      />
    </section>
  );
}

export { ThreadPanel };
