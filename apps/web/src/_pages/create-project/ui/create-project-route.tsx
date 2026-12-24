import { PermissionGuard } from "@/features/auth";

import { PROJECT_CREATE_ALLOWED_ROLES } from "../model/project-roles";
import { CreateProjectPage } from "./create-project-page";

type CreateProjectRouteProps = {
  params: Promise<{ workspaceId: string }>;
};

// Адаптер маршрута: читает params сегмента и передаёт workspaceId на страницу.
async function CreateProjectRoute(props: CreateProjectRouteProps) {
  const { workspaceId } = await props.params;

  return (
    <PermissionGuard allowedRoles={PROJECT_CREATE_ALLOWED_ROLES}>
      <CreateProjectPage workspaceId={workspaceId} />
    </PermissionGuard>
  );
}

export { CreateProjectRoute };
export type { CreateProjectRouteProps };
