"use client";

import type { ReactNode } from "react";

import { useProjectsControllerFindOne } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Container } from "@/shared/ui/container";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import {
  PROJECT_PAGE_TEXTS,
  projectLoadErrorMessage,
} from "../model/project-page";

type ProjectLayoutProps = {
  workspaceId: string;
  projectId: string;
  children: ReactNode;
};

/** Общий каркас страниц проекта: имя, ключ и проверка доступа к проекту. */
function ProjectLayout(props: ProjectLayoutProps) {
  const { workspaceId, projectId, children } = props;
  const projectQuery = useProjectsControllerFindOne(workspaceId, projectId);

  return (
    <div className="flex flex-col">
      <div className="border-b border-border-subtle bg-card">
        <Container className="flex flex-wrap items-center justify-between gap-4 py-6 lg:py-8">
          <div className="flex flex-col gap-2">
            <Typography as="h1">
              {projectQuery.data?.name ?? PROJECT_PAGE_TEXTS.title}
            </Typography>
            {projectQuery.data && (
              <div className="flex items-center gap-2">
                <Badge variant="secondary">{projectQuery.data.key}</Badge>
              </div>
            )}
          </div>
        </Container>
      </div>

      <Container className="py-6 lg:py-8">
        {projectQuery.isPending && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Spinner />
            <Typography as="p" variant="body-small">
              Открываем проект…
            </Typography>
          </div>
        )}
        {projectQuery.isError && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-col items-start gap-2">
              <span>{projectLoadErrorMessage(projectQuery.error)}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void projectQuery.refetch()}
              >
                Повторить
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {projectQuery.data && children}
      </Container>
    </div>
  );
}

export { ProjectLayout };
export type { ProjectLayoutProps };
