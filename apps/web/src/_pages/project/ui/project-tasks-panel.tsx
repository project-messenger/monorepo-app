"use client";

import { useBoardControllerFindBoard } from "@/shared/api";
import type { BoardColumnWithTasks } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";
import {
  TaskCard,
  TaskCardDetails,
  TaskCardHeader,
  TaskCardId,
  TaskCardMeta,
  TaskCardNote,
  TaskCardPriority,
  TaskCardTitle,
} from "@/shared/ui/task-card";
import { Typography } from "@/shared/ui/typography";

import {
  TASK_BOARD_TEXTS,
  taskBoardErrorMessage,
  taskPriorityLabel,
  taskPriorityTone,
} from "../model/task-board";
import { TaskDetailsPanel } from "./task-details-panel";

type ProjectTasksPanelProps = {
  workspaceId: string;
  projectId: string;
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
};

type BoardColumnProps = {
  column: BoardColumnWithTasks;
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
};

function BoardColumn(props: BoardColumnProps) {
  const { column, selectedTaskId, onSelectTask } = props;

  return (
    <section
      aria-label={column.name}
      className="flex min-w-[15rem] flex-1 flex-col gap-3 rounded-xl bg-muted/40 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <Typography as="h3" variant="heading-subsection">
          {column.name}
        </Typography>
        <Typography
          as="span"
          variant="caption"
          className="text-muted-foreground"
        >
          {column.tasks.length}
        </Typography>
      </div>
      {column.tasks.length === 0 ? (
        <Typography
          as="p"
          variant="body-small"
          className="text-muted-foreground"
        >
          {TASK_BOARD_TEXTS.noTasks}
        </Typography>
      ) : (
        <ul className="flex flex-col gap-2">
          {column.tasks.map((task) => (
            <li key={task.id}>
              <TaskCard
                variant={task.blockedReason ? "blocked" : "standard"}
                role="button"
                tabIndex={0}
                aria-label={TASK_BOARD_TEXTS.taskOpenLabel(
                  task.key,
                  task.title,
                )}
                aria-expanded={selectedTaskId === task.id}
                aria-controls="task-details-panel"
                onClick={() => onSelectTask(task.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectTask(task.id);
                  }
                }}
                className="w-full cursor-pointer text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <TaskCardHeader>
                  <TaskCardId>{task.key}</TaskCardId>
                </TaskCardHeader>
                <TaskCardTitle>{task.title}</TaskCardTitle>
                <TaskCardMeta>
                  <TaskCardPriority priority={taskPriorityTone(task.priority)}>
                    Приоритет: {taskPriorityLabel(task.priority)}
                  </TaskCardPriority>
                  <TaskCardDetails>
                    {task.assignee?.name ?? TASK_BOARD_TEXTS.assigneeMissing}
                    {task.dueDate
                      ? TASK_BOARD_TEXTS.duePrefix(task.dueDate)
                      : ""}
                  </TaskCardDetails>
                </TaskCardMeta>
                {task.blockedReason && (
                  <TaskCardNote>
                    {TASK_BOARD_TEXTS.taskBlocked(task.blockedReason)}
                  </TaskCardNote>
                )}
              </TaskCard>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ProjectTasksPanel(props: ProjectTasksPanelProps) {
  const { workspaceId, projectId, selectedTaskId, onSelectTask } = props;
  const boardQuery = useBoardControllerFindBoard(workspaceId, projectId);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Typography as="h2" variant="heading-section">
          {TASK_BOARD_TEXTS.boardHeading}
        </Typography>
        <Typography as="p" variant="body" className="text-muted-foreground">
          {TASK_BOARD_TEXTS.boardDescription}
        </Typography>
      </div>

      {boardQuery.isPending && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          <Typography as="p" variant="body-small">
            {TASK_BOARD_TEXTS.loading}
          </Typography>
        </div>
      )}
      {boardQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>
              {TASK_BOARD_TEXTS.loadError}:{" "}
              {taskBoardErrorMessage(boardQuery.error)}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void boardQuery.refetch()}
            >
              {TASK_BOARD_TEXTS.retry}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {boardQuery.data && boardQuery.data.length === 0 && (
        <Typography as="p" variant="body" className="text-muted-foreground">
          {TASK_BOARD_TEXTS.empty}
        </Typography>
      )}
      {boardQuery.data && boardQuery.data.length > 0 && (
        <div className="flex flex-col gap-3 overflow-x-auto pb-2 lg:flex-row lg:items-start">
          {boardQuery.data.map((column) => (
            <BoardColumn
              key={column.id}
              column={column}
              selectedTaskId={selectedTaskId}
              onSelectTask={(taskId) => onSelectTask(taskId)}
            />
          ))}
        </div>
      )}

      {selectedTaskId && (
        <TaskDetailsPanel
          key={selectedTaskId}
          workspaceId={workspaceId}
          projectId={projectId}
          taskId={selectedTaskId}
          onClose={() => onSelectTask(null)}
        />
      )}
    </div>
  );
}

export { ProjectTasksPanel };
export type { ProjectTasksPanelProps };
