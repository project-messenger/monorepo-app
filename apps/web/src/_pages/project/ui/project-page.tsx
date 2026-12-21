"use client";

import { useProjectsControllerFindOne } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Container } from "@/shared/ui/container";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { GithubSettingsPanel } from "./github-settings-panel";
import {
  PROJECT_PAGE_TEXTS,
  projectLoadErrorMessage,
} from "../model/project-page";

type ProjectPageProps = {
  workspaceId: string;
  projectId: string;
  initialInstallationId?: string;
  githubResult?: string;
};

function ProjectPage(props: ProjectPageProps) {
  const { workspaceId, projectId, initialInstallationId, githubResult } = props;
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
              Загружаем проект…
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
        {projectQuery.data && (
          <GithubSettingsPanel
            workspaceId={workspaceId}
            projectId={projectId}
            canManage={projectQuery.data.role === "project_admin"}
            initialInstallationId={initialInstallationId}
            githubResult={githubResult}
          />
        )}
      </Container>
    </div>
  );
}

export { ProjectPage };
export type { ProjectPageProps };
