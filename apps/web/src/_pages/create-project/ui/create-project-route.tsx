import { CreateProjectPage } from "./create-project-page";

type CreateProjectRouteProps = {
  params: Promise<{ workspaceId: string }>;
};

// Адаптер маршрута: читает params сегмента и передаёт workspaceId на страницу.
async function CreateProjectRoute(props: CreateProjectRouteProps) {
  const { workspaceId } = await props.params;

  return <CreateProjectPage workspaceId={workspaceId} />;
}

export { CreateProjectRoute };
export type { CreateProjectRouteProps };
