import { DirectMessagePage } from "@/_pages/direct-messages";

export { metadata } from "@/_pages/direct-messages";

export default async function DirectMessageRoute({
  params,
}: PageProps<"/[workspaceId]/direct-messages/[conversationId]">) {
  const { workspaceId, conversationId } = await params;

  return (
    <DirectMessagePage
      workspaceId={workspaceId}
      conversationId={conversationId}
    />
  );
}
