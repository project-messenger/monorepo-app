import { ProjectChannelPage } from "./project-channel-page";

type ProjectChannelRouteProps = {
  params: Promise<{
    workspaceId: string;
    projectId: string;
    channelId: string;
  }>;
};

/** Адаптер маршрута канала проекта. */
async function ProjectChannelRoute(props: ProjectChannelRouteProps) {
  const { workspaceId, projectId, channelId } = await props.params;

  return (
    <ProjectChannelPage
      workspaceId={workspaceId}
      projectId={projectId}
      channelId={channelId}
    />
  );
}

export { ProjectChannelRoute };
export type { ProjectChannelRouteProps };
