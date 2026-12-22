import { ProjectIndexPage } from "./project-index-page";

type ProjectIndexRouteProps = {
  params: Promise<{ workspaceId: string; projectId: string }>;
};

/** Адаптер корневого маршрута проекта. */
async function ProjectIndexRoute(props: ProjectIndexRouteProps) {
  const { workspaceId, projectId } = await props.params;

  return <ProjectIndexPage workspaceId={workspaceId} projectId={projectId} />;
}

export { ProjectIndexRoute };
export type { ProjectIndexRouteProps };
