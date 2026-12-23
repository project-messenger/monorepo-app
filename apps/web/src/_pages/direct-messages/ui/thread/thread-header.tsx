import { XIcon } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

type ThreadHeaderProps = {
  onClose: () => void;
};

/** Шапка ветки обсуждения. */
function ThreadHeader(props: ThreadHeaderProps) {
  const { onClose } = props;

  return (
    <header className="flex shrink-0 items-start justify-between gap-2 border-b border-border-subtle pb-3">
      <div className="flex min-w-0 flex-col gap-1">
        <Typography as="h2" variant="heading-panel">
          Ветка обсуждения
        </Typography>

        <Typography as="p" variant="caption" className="text-muted-foreground">
          Только участники этого диалога
        </Typography>
      </div>

      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Закрыть ветку обсуждения"
        onClick={onClose}
      >
        <XIcon aria-hidden />
      </Button>
    </header>
  );
}

export { ThreadHeader };
