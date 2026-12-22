"use client";

import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { Message } from "@app/shared";

import {
  conversationsControllerFindMessages,
  getConversationsControllerFindMessagesQueryKey,
  useSession,
} from "@/shared/api";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import { channelMessagesErrorMessage, MESSAGES_TEXTS } from "../model/messages";
import { MessageComposer } from "./message-composer";
import { MessageItem } from "./message-item";
import { ThreadPanel } from "./thread-panel";

const MESSAGES_PAGE_SIZE = 50;

type ChannelFeedProps = {
  channelId: string;
};

function mergeMessagePages(
  pages: readonly { messages: Message[] }[],
): Message[] {
  const seen = new Set<string>();
  const messages: Message[] = [];
  // Pages come newest first; show the oldest loaded page at the top.
  for (const page of [...pages].reverse()) {
    for (const message of page.messages) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      messages.push(message);
    }
  }
  return messages;
}

function ChannelFeed(props: ChannelFeedProps) {
  const { channelId } = props;
  const session = useSession();
  const currentUserId = session.data?.id;
  const [activeRootId, setActiveRootId] = useState<string | null>(null);
  const messagesQuery = useInfiniteQuery({
    queryKey: getConversationsControllerFindMessagesQueryKey(channelId, {
      limit: MESSAGES_PAGE_SIZE,
    }),
    queryFn: ({ pageParam, signal }) =>
      conversationsControllerFindMessages(
        channelId,
        {
          limit: MESSAGES_PAGE_SIZE,
          ...(pageParam === undefined ? {} : { beforeSeq: pageParam }),
        },
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => {
      const oldest = lastPage.messages[0];
      return lastPage.hasMore && oldest !== undefined ? oldest.seq : undefined;
    },
  });
  const messages = mergeMessagePages(messagesQuery.data?.pages ?? []);
  const initialError =
    messagesQuery.isError && messagesQuery.data === undefined;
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
          {initialError && (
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
          {messagesQuery.isFetchNextPageError && (
            <Typography
              as="p"
              variant="body-small"
              className="text-destructive"
            >
              {MESSAGES_TEXTS.messagesError}:{" "}
              {channelMessagesErrorMessage(messagesQuery.error)}
            </Typography>
          )}
          {messagesQuery.hasNextPage && (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={messagesQuery.isFetchingNextPage}
                onClick={() => void messagesQuery.fetchNextPage()}
              >
                {messagesQuery.isFetchingNextPage
                  ? MESSAGES_TEXTS.loadingMore
                  : MESSAGES_TEXTS.loadMore}
              </Button>
            </div>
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
          {messagesQuery.data !== undefined && (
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

export { ChannelFeed };
export type { ChannelFeedProps };
