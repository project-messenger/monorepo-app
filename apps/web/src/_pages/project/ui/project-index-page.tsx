"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { useChannelsControllerFindAll } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { PROJECT_PAGE_TEXTS } from "../model/project-page";

type ProjectIndexPageProps = {
  workspaceId: string;
  projectId: string;
};

/** Корень проекта ведёт в первый доступный канал, а без каналов — на доску. */
function ProjectIndexPage(props: ProjectIndexPageProps) {
  const { workspaceId, projectId } = props;
  const router = useRouter();
  const channelsQuery = useChannelsControllerFindAll(workspaceId, projectId);

  const firstChannel = channelsQuery.data?.find((channel) => channel.isMember);
  const destination =
    channelsQuery.isError || firstChannel === undefined
      ? ROUTES.workspaceProjectBoard(workspaceId, projectId)
      : ROUTES.workspaceProjectChannel(workspaceId, projectId, firstChannel.id);

  useEffect(() => {
    if (channelsQuery.isSuccess || channelsQuery.isError) {
      router.replace(destination);
    }
  }, [channelsQuery.isError, channelsQuery.isSuccess, destination, router]);

  return (
    <div className="flex items-center gap-2 text-muted-foreground">
      <Spinner />
      <Typography as="p" variant="body-small">
        {PROJECT_PAGE_TEXTS.opening}
      </Typography>
    </div>
  );
}

export { ProjectIndexPage };
export type { ProjectIndexPageProps };
