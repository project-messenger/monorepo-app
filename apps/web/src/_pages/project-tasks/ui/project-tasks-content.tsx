"use client";

import NextLink from "next/link";

import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Loader } from "@/shared/ui/loader";
import { Typography } from "@/shared/ui/typography";

import {
  CREATE_TASK_LABEL,
  EMPTY_TASKS_TEXT,
  NON_MEMBER_TEXT,
  PROJECT_LOADER_LABEL,
  RETRY_LABEL,
  TASKS_LOADER_LABEL,
  TASKS_LOAD_ERROR_TEXT,
} from "../config/project-tasks";
import type { useProjectTasksPageData } from "../model/use-project-tasks-page-data";
import { ProjectTasksTable } from "./project-tasks-table";

export type ProjectTasksContentProps = {
  model: ReturnType<typeof useProjectTasksPageData>;
};

export function ProjectTasksContent({ model }: ProjectTasksContentProps) {
  if (model.isProjectPending) {
    return (
      <div className="mt-8">
        <Loader size="md" label={PROJECT_LOADER_LABEL} />
      </div>
    );
  }
  if (model.isProjectError) {
    return (
      <div className="mt-8 flex flex-col items-start gap-4">
        <Alert variant="destructive">
          <AlertDescription>{model.projectErrorMessage}</AlertDescription>
        </Alert>
        <Button
          type="button"
          variant="outline"
          size="app"
          onClick={model.onRetryProject}
        >
          {RETRY_LABEL}
        </Button>
      </div>
    );
  }
  if (model.isNonMember) {
    return (
      <div className="mt-8">
        <Typography as="p" variant="body" className="text-muted-foreground">
          {NON_MEMBER_TEXT}
        </Typography>
      </div>
    );
  }
  if (model.isTasksPending) {
    return (
      <div className="mt-8">
        <Loader size="md" label={TASKS_LOADER_LABEL} />
      </div>
    );
  }
  if (model.isTasksError) {
    return (
      <div className="mt-8 flex flex-col items-start gap-4">
        <Alert variant="destructive">
          <AlertDescription>{TASKS_LOAD_ERROR_TEXT}</AlertDescription>
        </Alert>
        <Button
          type="button"
          variant="outline"
          size="app"
          onClick={model.onRetryTasks}
        >
          {RETRY_LABEL}
        </Button>
      </div>
    );
  }
  if (model.isTasksEmpty) {
    return (
      <div className="mt-8 flex flex-col items-start gap-4 rounded-xl bg-card p-6">
        <Typography as="p" variant="body" className="text-muted-foreground">
          {EMPTY_TASKS_TEXT}
        </Typography>
        <Button
          nativeButton={false}
          render={<NextLink href={model.createTaskHref} role="link" />}
          variant="default"
          size="app"
        >
          {CREATE_TASK_LABEL}
        </Button>
      </div>
    );
  }
  return (
    <div className="mt-8">
      <ProjectTasksTable tasks={model.tasks} />
    </div>
  );
}
