import type { ReactNode } from "react";

import { ProjectLayout } from "./project-layout";

type ProjectLayoutRouteProps = {
  params: Promise<{ workspaceId: string; projectId: string }>;
  children: ReactNode;
};

/** Адаптер лейаута маршрута проекта: читает workspaceId и projectId. */
async function ProjectLayoutRoute(props: ProjectLayoutRouteProps) {
  const { params, children } = props;
  const { workspaceId, projectId } = await params;

  return (
    <ProjectLayout workspaceId={workspaceId} projectId={projectId}>
      {children}
    </ProjectLayout>
  );
}

export { ProjectLayoutRoute };
export type { ProjectLayoutRouteProps };
