import { normalizeGithubInstallationId } from "@/shared/api";

import { ProjectPage } from "./project-page";

type ProjectRouteProps = {
  params: Promise<{ workspaceId: string; projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Адаптер маршрута: читает workspaceId, projectId и параметры GitHub из URL. */
async function ProjectRoute(props: ProjectRouteProps) {
  const { params, searchParams } = props;
  const [{ workspaceId, projectId }, query] = await Promise.all([
    params,
    searchParams,
  ]);

  return (
    <ProjectPage
      workspaceId={workspaceId}
      projectId={projectId}
      initialInstallationId={normalizeGithubInstallationId(
        firstValue(query.installationId) ?? firstValue(query.installation_id),
      )}
      initialTab={firstValue(query.tab)}
      githubResult={firstValue(query.github)}
    />
  );
}

export { ProjectRoute };
export type { ProjectRouteProps };
