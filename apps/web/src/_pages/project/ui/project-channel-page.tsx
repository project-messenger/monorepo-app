"use client";

import { useChannelsControllerFindOne } from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { channelMessagesErrorMessage, MESSAGES_TEXTS } from "../model/messages";
import { ChannelFeed } from "./channel-feed";

type ProjectChannelPageProps = {
  workspaceId: string;
  projectId: string;
  channelId: string;
};

function ProjectChannelPage(props: ProjectChannelPageProps) {
  const { workspaceId, projectId, channelId } = props;
  const channelQuery = useChannelsControllerFindOne(
    workspaceId,
    projectId,
    channelId,
  );

  return (
    <div className="flex flex-col gap-4">
      {channelQuery.isPending && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          <Typography as="p" variant="body-small">
            {MESSAGES_TEXTS.channelLoading}
          </Typography>
        </div>
      )}
      {channelQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>
              {MESSAGES_TEXTS.channelLoadError}:{" "}
              {channelMessagesErrorMessage(channelQuery.error)}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void channelQuery.refetch()}
            >
              {MESSAGES_TEXTS.channelsRetry}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {channelQuery.data && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Typography as="h2" variant="heading-section">
              # {channelQuery.data.name}
            </Typography>
            {channelQuery.data.isPrivate && (
              <Badge variant="secondary">
                {MESSAGES_TEXTS.privateChannelBadge}
              </Badge>
            )}
          </div>
          <ChannelFeed key={channelId} channelId={channelId} />
        </>
      )}
    </div>
  );
}

export { ProjectChannelPage };
export type { ProjectChannelPageProps };
