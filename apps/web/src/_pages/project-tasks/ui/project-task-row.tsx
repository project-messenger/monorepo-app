import { useEffect, useRef } from "react";
import { formatTaskDueDate } from "@/entities/task";
import type { TaskCard } from "@/shared/api";
import { TableCell, TableRow } from "@/shared/ui/table";
import { Typography } from "@/shared/ui/typography";

import { EMPTY_DASH } from "../config/project-tasks";

export type ProjectTaskRowProps = {
  task: TaskCard;
  created: boolean;
};

export function ProjectTaskRow({ task, created }: ProjectTaskRowProps) {
  const row = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (created) row.current?.scrollIntoView({ block: "center" });
  }, [created]);
  const assigneeName = task.assignee?.name ?? EMPTY_DASH;
  const dueDateText = formatTaskDueDate(task.dueDate);
  return (
    <TableRow
      ref={row}
      aria-current={created || undefined}
      className="h-15.5 border-border aria-[current=true]:bg-accent"
    >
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
