"use client";

import { useWorkspacesControllerFindMine } from "@/shared/api";
import { Typography } from "@/shared/ui/typography";

import { PAGE_TITLE } from "../config/page-title";
import { useDirectMessage } from "../model/use-direct-message";
import { DirectMessageHeader } from "./header/direct-message-header";
import { DirectMessageBody } from "./body/direct-message-body";
import { DirectMessagePanel } from "./body/direct-message-panel";

import { useState } from "react";
import { ThreadPanel } from "./thread/thread-panel";

type DirectMessageContentProps = {
  workspaceId: string;
  conversationId: string;
};

function DirectMessageContent(props: DirectMessageContentProps) {
  const { workspaceId, conversationId } = props;
  const [isThreadOpen, setIsThreadOpen] = useState(true);

  const conversationQuery = useDirectMessage(workspaceId, conversationId);
  const conversation = conversationQuery.data;

  const workspacesQuery = useWorkspacesControllerFindMine({
    query: {
      enabled: !!conversation,
    },
  });

  const workspace = workspacesQuery.data?.find(
    (workspace) => workspace.id === workspaceId,
  );

  return (
    <div className="flex min-h-0 flex-col lg:h-svh">
      {conversation ? (
        <>
          <DirectMessageHeader
            workspaceName={workspace?.name}
            otherUser={conversation.otherUser}
          />

          <DirectMessageBody>
            <DirectMessagePanel otherUserName={conversation.otherUser.name} />
            {isThreadOpen && (
              <ThreadPanel onClose={() => setIsThreadOpen(false)} />
            )}
          </DirectMessageBody>
        </>
      ) : (
        <div className="border-b border-border-subtle bg-card p-6">
          <Typography as="h1">{PAGE_TITLE}</Typography>
        </div>
      )}
    </div>
  );
}

export { DirectMessageContent };
