"use client";

import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Loader } from "@/shared/ui/loader";
import { Typography } from "@/shared/ui/typography";

import {
  NON_MEMBER_TEXT,
  PROJECT_LOADER_LABEL,
  RETRY_LABEL,
  STATUSES_EMPTY_TEXT,
  STATUSES_LOADER_LABEL,
} from "../config/create-task";
import type { useCreateTaskPageData } from "../model/use-create-task-page-data";
import { CreateTaskForm } from "./create-task-form";

export type CreateTaskContentProps = {
  model: ReturnType<typeof useCreateTaskPageData>;
};

export function CreateTaskContent({ model }: CreateTaskContentProps) {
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
  if (model.isStatusesPending) {
    return (
      <div className="mt-8">
        <Loader size="md" label={STATUSES_LOADER_LABEL} />
      </div>
    );
  }
  if (model.isStatusesError) {
    return (
      <div className="mt-8 flex flex-col items-start gap-4">
        <Alert variant="destructive">
          <AlertDescription>{model.statusesErrorMessage}</AlertDescription>
        </Alert>
        <Button
          type="button"
          variant="outline"
          size="app"
          onClick={model.onRetryStatuses}
        >
          {RETRY_LABEL}
        </Button>
      </div>
    );
  }
  if (model.isStatusesEmpty) {
    return (
      <div className="mt-8">
        <Typography as="p" variant="body" className="text-muted-foreground">
          {STATUSES_EMPTY_TEXT}
        </Typography>
      </div>
    );
  }
  return (
    <CreateTaskForm
      workspaceId={model.workspaceId}
      projectId={model.projectId}
      initialStatusId={model.initialStatusId}
      authorName={model.authorName}
      members={model.members}
      statuses={model.statuses}
      membersIsPending={model.membersIsPending}
      membersIsError={model.membersIsError}
      onRetryMembers={model.onRetryMembers}
    />
  );
}
