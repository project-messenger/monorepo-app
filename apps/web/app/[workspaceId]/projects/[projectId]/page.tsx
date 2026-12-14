import { ProjectPage } from "@/_pages/project";

// Страница читает params, поэтому её сегмент не может быть мгновенным.
export const instant = false;

export default async function ProjectPageRoute({
  params,
}: PageProps<"/[workspaceId]/projects/[projectId]">) {
  await params;

  return <ProjectPage />;
}
