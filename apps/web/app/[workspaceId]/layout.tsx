import { WorkspaceLayout } from "@/_app";

// Все страницы пространства зависят от params, поэтому сегмент не пререндерится.
export const instant = false;

export default async function WorkspaceRootLayout({
  children,
  params,
}: LayoutProps<"/[workspaceId]">) {
  const { workspaceId } = await params;

  return (
    <WorkspaceLayout workspaceId={workspaceId}>{children}</WorkspaceLayout>
  );
}
