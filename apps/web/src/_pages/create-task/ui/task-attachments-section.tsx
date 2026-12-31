import { Button } from "@/shared/ui/button";
import { Typography } from "@/shared/ui/typography";

import {
  ATTACH_FILE_LABEL,
  ATTACHMENTS_TITLE,
  LINK_MESSAGE_LABEL,
} from "../config/create-task";

export function TaskAttachmentsSection() {
  return (
    <div className="flex flex-col gap-3">
      <Typography as="h3" variant="heading-subsection">
        {ATTACHMENTS_TITLE}
      </Typography>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[2fr_3fr]">
        <Button
          type="button"
          variant="default"
          size="app"
          disabled
          className="bg-surface-pinned text-primary disabled:opacity-100"
        >
          {ATTACH_FILE_LABEL}
        </Button>
        <Button
          type="button"
          variant="default"
          size="app"
          disabled
          className="bg-surface-pinned text-primary disabled:opacity-100"
        >
          {LINK_MESSAGE_LABEL}
        </Button>
      </div>
    </div>
  );
}
