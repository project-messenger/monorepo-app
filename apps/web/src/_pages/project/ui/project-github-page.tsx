"use client";

import { useProjectsControllerFindOne } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { projectLoadErrorMessage } from "../model/project-page";
import { GithubSettingsPanel } from "./github-settings-panel";

type ProjectGithubPageProps = {
  workspaceId: string;
  projectId: string;
  initialInstallationId?: string;
  githubResult?: string;
};

function ProjectGithubPage(props: ProjectGithubPageProps) {
  const { workspaceId, projectId, initialInstallationId, githubResult } = props;
  const projectQuery = useProjectsControllerFindOne(workspaceId, projectId);

  if (projectQuery.isPending) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Spinner />
        <Typography as="p" variant="body-small">
          Загружаем проект…
        </Typography>
      </div>
    );
  }

  if (projectQuery.isError) {
    return (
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
    );
  }

  return (
    <GithubSettingsPanel
      workspaceId={workspaceId}
      projectId={projectId}
      canManage={projectQuery.data.role === "project_admin"}
      initialInstallationId={initialInstallationId}
      githubResult={githubResult}
    />
  );
}

export { ProjectGithubPage };
export type { ProjectGithubPageProps };
