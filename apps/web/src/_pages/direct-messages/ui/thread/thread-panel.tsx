import { MessageComposer } from "../message-composer/message-composer";
import { MessageList } from "../messages/message-list";
import { ThreadHeader } from "./thread-header";
import { THREAD_DEMO_ENTRIES } from "../../config/demo-messages";

type ThreadPanelProps = {
  onClose: () => void;
};

/** Панель ветки обсуждения. */
function ThreadPanel(props: ThreadPanelProps) {
  const { onClose } = props;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 rounded-sm bg-surface p-6 text-surface-foreground">
      <ThreadHeader onClose={onClose} />

      <MessageList entries={THREAD_DEMO_ENTRIES} />

      <MessageComposer variant="thread" placeholder="Ответить в ветке…" />
    </section>
  );
}

export { ThreadPanel };
