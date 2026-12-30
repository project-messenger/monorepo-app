import { useSearchParams } from "next/navigation";
import type { TaskCard } from "@/shared/api";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";

import {
  COLUMN_ASSIGNEE,
  COLUMN_DUE_DATE,
  COLUMN_STATUS,
  COLUMN_TASK,
} from "../config/project-tasks";
import { ProjectTaskRow } from "./project-task-row";

export type ProjectTasksTableProps = {
  tasks: readonly TaskCard[];
};

export function ProjectTasksTable({ tasks }: ProjectTasksTableProps) {
  const createdId = useSearchParams().get("created");
  return (
    <div className="rounded-xl bg-card">
      <Table>
        <TableHeader>
          <TableRow className="border-border-subtle hover:bg-transparent">
            <TableHead className="h-12 w-1/2 px-6">{COLUMN_TASK}</TableHead>
            <TableHead className="h-12 px-6">{COLUMN_ASSIGNEE}</TableHead>
            <TableHead className="h-12 px-6">{COLUMN_STATUS}</TableHead>
            <TableHead className="h-12 px-6">{COLUMN_DUE_DATE}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasks.map((task) => (
            <ProjectTaskRow
              key={task.id}
              task={task}
              created={task.id === createdId}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
