import type { ReactNode } from "react";

import { ThreadHeader } from "./thread-header";

type ThreadPanelProps = {
  history: ReactNode;
  composer: ReactNode;
  onClose: () => void;
};

/** Панель ветки обсуждения. */
function ThreadPanel(props: ThreadPanelProps) {
  const { history, composer, onClose } = props;

  return (
    <section
      aria-label="Ветка обсуждения"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 rounded-sm bg-surface p-6 text-surface-foreground"
    >
      <ThreadHeader onClose={onClose} />

      {history}

      {composer}
    </section>
  );
}

export { ThreadPanel };
