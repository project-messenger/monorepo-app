import { ProjectTasksPage } from "./project-tasks-page";

type ProjectTasksRouteProps = {
  params: Promise<{ workspaceId: string; projectId: string }>;
};

// Адаптер маршрута: читает params сегмента и передаёт workspaceId и projectId на страницу.
async function ProjectTasksRoute(props: ProjectTasksRouteProps) {
  const { workspaceId, projectId } = await props.params;

  return <ProjectTasksPage workspaceId={workspaceId} projectId={projectId} />;
}

export { ProjectTasksRoute };
export type { ProjectTasksRouteProps };
