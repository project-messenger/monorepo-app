import { CreateTaskPage } from "./create-task-page";

type CreateTaskRouteProps = {
  params: Promise<{ workspaceId: string; projectId: string }>;
};

// Адаптер маршрута: читает params сегмента и передаёт workspaceId и projectId на страницу.
async function CreateTaskRoute(props: CreateTaskRouteProps) {
  const { workspaceId, projectId } = await props.params;

  return <CreateTaskPage workspaceId={workspaceId} projectId={projectId} />;
}

export { CreateTaskRoute };
export type { CreateTaskRouteProps };
