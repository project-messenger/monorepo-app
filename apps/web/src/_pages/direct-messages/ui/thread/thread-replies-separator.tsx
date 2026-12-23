import { Separator } from "@/shared/ui/separator";
import { Typography } from "@/shared/ui/typography";

import { formatReplyCount } from "../../lib/format-reply-count";

type ThreadRepliesSeparatorProps = {
  count: number;
};

/** Разделитель исходного сообщения и ответов в ветке. */
function ThreadRepliesSeparator(props: ThreadRepliesSeparatorProps) {
  const { count } = props;

  return (
    <div className="flex items-center gap-2">
      <Separator className="flex-1 bg-border-subtle" aria-hidden />

      <Typography
        as="span"
        variant="caption-small"
        className="shrink-0 text-muted-foreground"
      >
        {formatReplyCount(count)}
      </Typography>

      <Separator className="flex-1 bg-border-subtle" aria-hidden />
    </div>
  );
}

export { ThreadRepliesSeparator };
