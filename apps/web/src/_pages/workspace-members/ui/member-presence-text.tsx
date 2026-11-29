import { cn } from "@/shared/lib/utils";
import { Typography } from "@/shared/ui/typography";

import {
  MEMBER_PRESENCE_CLASSES,
  MEMBER_PRESENCE_LABELS,
} from "../model/labels";
import type { MemberPresence } from "../model/types";

interface MemberPresenceTextProps {
  presence: MemberPresence;
  className?: string;
}

function MemberPresenceText({ presence, className }: MemberPresenceTextProps) {
  return (
    <Typography
      as="span"
      className={cn(MEMBER_PRESENCE_CLASSES[presence], className)}
    >
      {MEMBER_PRESENCE_LABELS[presence]}
    </Typography>
  );
}

export { MemberPresenceText };
export type { MemberPresenceTextProps };
