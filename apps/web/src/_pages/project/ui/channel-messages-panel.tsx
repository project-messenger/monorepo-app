"use client";

import { useState } from "react";
import type { Message } from "@app/shared";

import {
  useChannelsControllerFindAll,
  useConversationsControllerFindMessages,
  useSession,
} from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { Field, FieldLabel } from "@/shared/ui/field";
import { SingleSelect } from "@/shared/ui/single-select";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { channelMessagesErrorMessage, MESSAGES_TEXTS } from "../model/messages";
import { MessageComposer } from "./message-composer";
import { MessageItem } from "./message-item";
import { ThreadPanel } from "./thread-panel";

type ChannelFeedProps = {
  channelId: string;
};

function ChannelFeed(props: ChannelFeedProps) {
  const { channelId } = props;
  const session = useSession();
  const currentUserId = session.data?.id;
  const [activeRootId, setActiveRootId] = useState<string | null>(null);
  const messagesQuery = useConversationsControllerFindMessages(channelId, {
    limit: 50,
  });
  const messages = messagesQuery.data?.messages ?? [];
  const activeRoot =
    activeRootId === null
      ? null
      : (messages.find((message) => message.id === activeRootId) ?? null);

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-4">
          {messagesQuery.isPending && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Spinner />
              <Typography as="p" variant="body-small">
                {MESSAGES_TEXTS.messagesLoading}
              </Typography>
            </div>
          )}
          {messagesQuery.isError && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-col items-start gap-2">
                <span>
                  {MESSAGES_TEXTS.messagesError}:{" "}
                  {channelMessagesErrorMessage(messagesQuery.error)}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void messagesQuery.refetch()}
                >
                  {MESSAGES_TEXTS.messagesRetry}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {messagesQuery.data?.hasMore && (
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {MESSAGES_TEXTS.oldMessagesNote}
            </Typography>
          )}
          {messagesQuery.isSuccess && messages.length === 0 && (
            <Typography
              as="p"
              variant="body-small"
              className="text-muted-foreground"
            >
              {MESSAGES_TEXTS.messagesEmpty}
            </Typography>
          )}
          {messages.length > 0 && (
            <ul className="flex flex-col gap-2">
              {messages.map((message) => (
                <li key={message.id}>
                  <MessageItem
                    message={message}
                    currentUserId={currentUserId}
                    onOpenThread={(root: Message) => setActiveRootId(root.id)}
                  />
                </li>
              ))}
            </ul>
          )}
          {!messagesQuery.isError && (
            <MessageComposer
              conversationId={channelId}
              inputId={`channel-message-${channelId}`}
            />
          )}
        </CardContent>
      </Card>

      {activeRoot && (
        <ThreadPanel
          key={activeRoot.id}
          channelId={channelId}
          root={activeRoot}
          currentUserId={currentUserId}
          onClose={() => setActiveRootId(null)}
        />
      )}
    </div>
  );
}

type ChannelMessagesPanelProps = {
  workspaceId: string;
  projectId: string;
};

function ChannelMessagesPanel(props: ChannelMessagesPanelProps) {
  const { workspaceId, projectId } = props;
  const channelsQuery = useChannelsControllerFindAll(workspaceId, projectId);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(
    null,
  );
  const channels = channelsQuery.data ?? [];
  const memberChannels = channels.filter((channel) => channel.isMember);
  const hiddenChannelsCount = channels.length - memberChannels.length;
  const activeChannel =
    memberChannels.find((channel) => channel.id === selectedChannelId) ??
    memberChannels[0] ??
    null;
  const channelOptions = memberChannels.map((channel) => ({
    value: channel.id,
    label: channel.name,
  }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Typography as="h2" variant="heading-section">
          {MESSAGES_TEXTS.title}
        </Typography>
        {activeChannel !== null && (
          <Field>
            <FieldLabel htmlFor="project-channel">
              {MESSAGES_TEXTS.channelLabel}
            </FieldLabel>
            <SingleSelect
              id="project-channel"
              variant="settings"
              options={channelOptions}
              value={activeChannel.id}
              onValueChange={setSelectedChannelId}
              className="max-w-[20rem]"
            />
          </Field>
        )}
      </div>

      {channelsQuery.isPending && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          <Typography as="p" variant="body-small">
            {MESSAGES_TEXTS.channelsLoading}
          </Typography>
        </div>
      )}
      {channelsQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>
              {MESSAGES_TEXTS.channelsError}:{" "}
              {channelMessagesErrorMessage(channelsQuery.error)}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void channelsQuery.refetch()}
            >
              {MESSAGES_TEXTS.channelsRetry}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {channelsQuery.isSuccess && hiddenChannelsCount > 0 && (
        <Typography
          as="p"
          variant="body-small"
          className="text-muted-foreground"
        >
          {MESSAGES_TEXTS.channelsHidden}
        </Typography>
      )}
      {channelsQuery.isSuccess && activeChannel === null && (
        <Typography as="p" variant="body" className="text-muted-foreground">
          {channels.length === 0
            ? MESSAGES_TEXTS.channelsEmpty
            : MESSAGES_TEXTS.noMemberChannels}
        </Typography>
      )}
      {activeChannel !== null && (
        <ChannelFeed key={activeChannel.id} channelId={activeChannel.id} />
      )}
    </div>
  );
}

export { ChannelMessagesPanel };
export type { ChannelMessagesPanelProps };
