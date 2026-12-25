import { ProjectPage } from "./project-page";

type ProjectRouteProps = {
  params: Promise<{ workspaceId: string; projectId: string }>;
};

// Адаптер маршрута: читает params сегмента и передаёт workspaceId и projectId на страницу.
async function ProjectRoute(props: ProjectRouteProps) {
  const { workspaceId, projectId } = await props.params;

  return <ProjectPage workspaceId={workspaceId} projectId={projectId} />;
}

export { ProjectRoute };
export type { ProjectRouteProps };
