import type { Metadata } from "next";
import { DirectMessageContent } from "./direct-message-content";
import { PAGE_TITLE } from "../config/page-title";

export const metadata: Metadata = { title: PAGE_TITLE };

type DirectMessagePageProps = {
  workspaceId: string;
  conversationId: string;
};

function DirectMessagePage(props: DirectMessagePageProps) {
  const { workspaceId, conversationId } = props;

  return (
    <DirectMessageContent
      workspaceId={workspaceId}
      conversationId={conversationId}
    />
  );
}

export { DirectMessagePage };
