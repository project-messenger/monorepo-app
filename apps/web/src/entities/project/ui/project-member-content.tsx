"use client";

import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Loader } from "@/shared/ui/loader";
import { Typography } from "@/shared/ui/typography";

import type { ReactNode } from "react";
import type { useProjectPageData } from "../model/use-project-page-data";

export function ProjectMemberContent({
  model,
  nonMemberText,
  children,
}: {
  model: ReturnType<typeof useProjectPageData>;
  nonMemberText: string;
  children: ReactNode;
}) {
  if (model.isProjectPending) {
    return (
      <div className="mt-8">
        <Loader size="md" label="Загрузка проекта" />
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
          Повторить
        </Button>
      </div>
    );
  }
  if (!model.isProjectMember) {
    return (
      <div className="mt-8">
        <Typography as="p" variant="body" className="text-muted-foreground">
          {nonMemberText}
        </Typography>
      </div>
    );
  }
  return children;
}
