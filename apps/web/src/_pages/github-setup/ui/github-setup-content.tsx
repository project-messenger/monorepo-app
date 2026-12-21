"use client";

import {
  useProjectsControllerFindAll,
  useWorkspacesControllerFindMine,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Link } from "@/shared/ui/link";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import {
  GITHUB_SETUP_TEXTS,
  githubSetupProjectHref,
} from "../model/github-setup";

type GithubSetupContentProps = {
  installationId?: string;
};

function LoadingRow(props: { text: string }) {
  const { text } = props;
  return (
    <div className="flex items-center gap-2 text-muted-foreground">
      <Spinner />
      <Typography as="p" variant="body-small">
        {text}
      </Typography>
    </div>
  );
}

function RetryAlert(props: { text: string; onRetry: () => void }) {
  const { text, onRetry } = props;
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-col items-start gap-2">
        <span>{text}</span>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          {GITHUB_SETUP_TEXTS.retry}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function WorkspaceProjects(props: {
  workspaceId: string;
  installationId?: string;
}) {
  const { workspaceId, installationId } = props;
  const projectsQuery = useProjectsControllerFindAll(workspaceId);

  if (projectsQuery.isPending) {
    return <LoadingRow text={GITHUB_SETUP_TEXTS.projectsLoading} />;
  }
  if (projectsQuery.isError) {
    return (
      <RetryAlert
        text={GITHUB_SETUP_TEXTS.projectsError}
        onRetry={() => void projectsQuery.refetch()}
      />
    );
  }
  if (projectsQuery.data.length === 0) {
    return (
      <Typography as="p" variant="body-small" className="text-muted-foreground">
        {GITHUB_SETUP_TEXTS.projectsEmpty}
      </Typography>
    );
  }
  const adminProjects = projectsQuery.data.filter(
    (project) => project.role === "project_admin",
  );
  if (adminProjects.length === 0) {
    return (
      <Typography as="p" variant="body-small" className="text-muted-foreground">
        {GITHUB_SETUP_TEXTS.projectsNoAdmin}
      </Typography>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {adminProjects.map((project) => (
        <li key={project.id}>
          <Link
            href={githubSetupProjectHref(
              workspaceId,
              project.id,
              installationId,
            )}
            className="font-medium"
          >
            {project.name}{" "}
            <span className="text-muted-foreground">({project.key})</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function GithubSetupContent(props: GithubSetupContentProps) {
  const { installationId } = props;
  const workspacesQuery = useWorkspacesControllerFindMine();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Typography as="h1">{GITHUB_SETUP_TEXTS.title}</Typography>
        <Typography as="p" variant="body" className="text-muted-foreground">
          {installationId
            ? GITHUB_SETUP_TEXTS.description
            : GITHUB_SETUP_TEXTS.missingInstallation}
        </Typography>
        {installationId && (
          <Typography as="p" variant="body-small" className="font-medium">
            {GITHUB_SETUP_TEXTS.installationId(installationId)}
          </Typography>
        )}
      </div>

      <div className="flex flex-col gap-4">
        {workspacesQuery.isPending && (
          <LoadingRow text={GITHUB_SETUP_TEXTS.workspacesLoading} />
        )}
        {workspacesQuery.isError && (
          <RetryAlert
            text={GITHUB_SETUP_TEXTS.workspacesError}
            onRetry={() => void workspacesQuery.refetch()}
          />
        )}
        {workspacesQuery.isSuccess && workspacesQuery.data.length === 0 && (
          <div className="flex flex-col items-start gap-3">
            <Typography as="p" variant="body" className="text-muted-foreground">
              {GITHUB_SETUP_TEXTS.workspacesEmpty}
            </Typography>
            <Link href={ROUTES.CREATE_WORKSPACE} className="font-medium">
              {GITHUB_SETUP_TEXTS.createWorkspace}
            </Link>
          </div>
        )}
        {workspacesQuery.isSuccess && workspacesQuery.data.length > 0 && (
          <div className="flex flex-col gap-4">
            {workspacesQuery.data.map((workspace) => (
              <section
                key={workspace.id}
                aria-label={workspace.name}
                className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4"
              >
                <Typography as="h2" variant="heading-subsection">
                  {workspace.name}
                </Typography>
                <WorkspaceProjects
                  workspaceId={workspace.id}
                  installationId={installationId}
                />
              </section>
            ))}
          </div>
        )}
      </div>

      <Link href={ROUTES.OVERVIEW} className="w-fit">
        {GITHUB_SETUP_TEXTS.overview}
      </Link>
    </div>
  );
}

export { GithubSetupContent };
export type { GithubSetupContentProps };
