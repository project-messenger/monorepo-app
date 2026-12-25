import { Checkbox } from "@/shared/ui/checkbox";
import { Typography } from "@/shared/ui/typography";

import { BLOCKING_LABEL, NOTIFICATION_HINT } from "../config/create-task";

export function TaskBlockingNotice() {
  return (
    <div className="mt-4 flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <Checkbox disabled aria-label={BLOCKING_LABEL} />
        <Typography as="span" variant="body" className="text-foreground">
          {BLOCKING_LABEL}
        </Typography>
      </div>
      <Typography as="p" variant="body" className="text-muted-foreground">
        {NOTIFICATION_HINT}
      </Typography>
    </div>
  );
}
