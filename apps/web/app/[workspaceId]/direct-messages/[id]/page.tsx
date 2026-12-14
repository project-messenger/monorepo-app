import { DirectMessagePage } from "@/_pages/direct-message";

// Страница читает params, поэтому её сегмент не может быть мгновенным.
export const instant = false;

export default async function DirectMessagePageRoute({
  params,
}: PageProps<"/[workspaceId]/direct-messages/[id]">) {
  await params;

  return <DirectMessagePage />;
}
