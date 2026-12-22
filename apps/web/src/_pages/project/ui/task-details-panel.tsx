"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

import { useTasksControllerFindOne } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import {
  TASK_BOARD_TEXTS,
  taskBoardErrorMessage,
  taskMetaLabel,
} from "../model/task-board";
import { TaskPullRequests } from "./task-pull-requests";

type TaskDetailsPanelProps = {
  workspaceId: string;
  projectId: string;
  taskId: string;
  onClose: () => void;
};

function TaskDetailsPanel(props: TaskDetailsPanelProps) {
  const { workspaceId, projectId, taskId, onClose } = props;
  const taskQuery = useTasksControllerFindOne(workspaceId, projectId, taskId);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    panelRef.current?.focus();
  }, [taskId]);

  return (
    <section
      id="task-details-panel"
      ref={panelRef}
      tabIndex={-1}
      aria-label={TASK_BOARD_TEXTS.cardTitle}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 outline-none lg:p-6"
    >
      <div className="flex items-start justify-between gap-2">
        <Typography as="h2" variant="heading-section">
          {TASK_BOARD_TEXTS.cardTitle}
        </Typography>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={TASK_BOARD_TEXTS.closeTask}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>

      {taskQuery.isPending && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          <Typography as="p" variant="body-small">
            {TASK_BOARD_TEXTS.taskLoading}
          </Typography>
        </div>
      )}
      {taskQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>
              {TASK_BOARD_TEXTS.taskLoadError}:{" "}
              {taskBoardErrorMessage(taskQuery.error)}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void taskQuery.refetch()}
            >
              {TASK_BOARD_TEXTS.retry}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {taskQuery.data && (
        <>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{taskQuery.data.key}</Badge>
              <Badge>{taskQuery.data.status.name}</Badge>
              {taskQuery.data.archivedAt && (
                <Badge variant="outline">{TASK_BOARD_TEXTS.taskArchived}</Badge>
              )}
            </div>
            <Typography as="h3" variant="heading-subsection">
              {taskQuery.data.title}
            </Typography>
            <Typography
              as="p"
              variant="body"
              className="whitespace-pre-wrap text-muted-foreground"
            >
              {taskQuery.data.description ||
                TASK_BOARD_TEXTS.taskDescriptionMissing}
            </Typography>
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {taskMetaLabel(
                taskQuery.data.assignee?.name,
                taskQuery.data.priority,
                taskQuery.data.dueDate,
              )}
            </Typography>
            {taskQuery.data.blockedReason && (
              <Typography
                as="p"
                variant="body-small"
                className="text-destructive"
              >
                {TASK_BOARD_TEXTS.taskBlocked(taskQuery.data.blockedReason)}
              </Typography>
            )}
            {taskQuery.data.checklist.length > 0 && (
              <div className="flex flex-col gap-1">
                <Typography as="h4" variant="heading-subsection">
                  {TASK_BOARD_TEXTS.checklistTitle}
                </Typography>
                <ul className="flex flex-col gap-1">
                  {taskQuery.data.checklist.map((item) => (
                    <li key={item.id}>
                      <Typography as="span" variant="body-small">
                        {item.isDone ? "✓" : "○"} {item.text}
                      </Typography>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <TaskPullRequests
            key={taskQuery.data.id}
            workspaceId={workspaceId}
            projectId={projectId}
            taskId={taskQuery.data.id}
            archived={taskQuery.data.archivedAt !== null}
          />
        </>
      )}
    </section>
  );
}

export { TaskDetailsPanel };
export type { TaskDetailsPanelProps };
