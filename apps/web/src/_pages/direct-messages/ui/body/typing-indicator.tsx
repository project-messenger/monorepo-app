import { EllipsisIcon } from "lucide-react";

import { getInitials } from "@/shared/lib/get-initials";
import { Avatar, AvatarFallback } from "@/shared/ui/avatar";
import { Typography } from "@/shared/ui/typography";

type TypingIndicatorProps = {
  name: string;
};

/** Индикатор набора сообщения собеседником. */
function TypingIndicator(props: TypingIndicatorProps) {
  const { name } = props;
  const [firstName] = name.trim().split(/\s+/);

  return (
    <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
      <Avatar size="sm" aria-hidden>
        <AvatarFallback>{getInitials(name)}</AvatarFallback>
      </Avatar>

      <EllipsisIcon className="size-4 shrink-0" aria-hidden />

      <Typography as="span" variant="caption">
        {firstName} печатает…
      </Typography>
    </div>
  );
}

export { TypingIndicator };
