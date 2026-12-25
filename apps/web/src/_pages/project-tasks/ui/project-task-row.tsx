import { formatTaskDueDate } from "@/entities/task";
import type { TaskCard } from "@/shared/api";
import { TableCell, TableRow } from "@/shared/ui/table";
import { Typography } from "@/shared/ui/typography";

import { EMPTY_DASH } from "../config/project-tasks";

export type ProjectTaskRowProps = {
  task: TaskCard;
};

export function ProjectTaskRow({ task }: ProjectTaskRowProps) {
  const assigneeName = task.assignee?.name ?? EMPTY_DASH;
  const dueDateText = formatTaskDueDate(task.dueDate);
  return (
    <TableRow className="h-15.5 border-border">
      <TableCell className="px-6 py-0">
        <div className="flex items-center gap-1">
          <Typography
            as="span"
            variant="caption"
            className="w-24 shrink-0 text-muted-foreground"
          >
            {task.key}
          </Typography>
          <Typography
            as="span"
            variant="label-button"
            className="min-w-0 truncate text-foreground"
          >
            {task.title}
          </Typography>
        </div>
      </TableCell>
      <TableCell className="px-6 py-0">
        <Typography as="span" variant="body" className="text-foreground">
          {assigneeName}
        </Typography>
      </TableCell>
      <TableCell className="px-6 py-0">
        <Typography as="span" variant="body" className="text-foreground">
          {task.status.name}
        </Typography>
      </TableCell>
      <TableCell className="px-6 py-0">
        <Typography as="span" variant="body" className="text-muted-foreground">
          {dueDateText}
        </Typography>
      </TableCell>
    </TableRow>
  );
}
