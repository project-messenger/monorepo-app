import { normalizeGithubInstallationId } from "@/shared/api";

import { ProjectGithubPage } from "./project-github-page";

type ProjectGithubRouteProps = {
  params: Promise<{ workspaceId: string; projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Адаптер маршрута настроек GitHub: читает installationId и результат OAuth. */
async function ProjectGithubRoute(props: ProjectGithubRouteProps) {
  const [{ workspaceId, projectId }, query] = await Promise.all([
    props.params,
    props.searchParams,
  ]);

  return (
    <ProjectGithubPage
      workspaceId={workspaceId}
      projectId={projectId}
      initialInstallationId={normalizeGithubInstallationId(
        firstValue(query.installationId) ?? firstValue(query.installation_id),
      )}
      githubResult={firstValue(query.github)}
    />
  );
}

export { ProjectGithubRoute };
export type { ProjectGithubRouteProps };
