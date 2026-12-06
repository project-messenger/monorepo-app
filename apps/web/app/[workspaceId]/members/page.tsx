import { WorkspaceMembersPage } from "@/_pages/workspace-members";

export { metadata } from "@/_pages/workspace-members";

// Страница читает params, поэтому её сегмент не может быть мгновенным.
export const instant = false;

export default async function WorkspaceMembersRoute({
  params,
}: PageProps<"/[workspaceId]/members">) {
  const { workspaceId } = await params;

  return <WorkspaceMembersPage workspaceId={workspaceId} />;
}
