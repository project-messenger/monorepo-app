import { ProjectBoardPage } from "./project-board-page";

type ProjectBoardRouteProps = {
  params: Promise<{ workspaceId: string; projectId: string }>;
};

/** Адаптер маршрута доски задач проекта. */
async function ProjectBoardRoute(props: ProjectBoardRouteProps) {
  const { workspaceId, projectId } = await props.params;

  return <ProjectBoardPage workspaceId={workspaceId} projectId={projectId} />;
}

export { ProjectBoardRoute };
export type { ProjectBoardRouteProps };
