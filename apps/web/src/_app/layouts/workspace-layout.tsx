import type { ReactNode } from "react";

import { SidebarMobile, WorkspaceSidebar } from "@/widgets/workspace-sidebar";

interface WorkspaceLayoutProps {
  workspaceId: string;
  children: ReactNode;
}

/** Каркас страниц пространства: сайдбар слева, контент справа. */
export function WorkspaceLayout({
  workspaceId,
  children,
}: WorkspaceLayoutProps) {
  return (
    <div className="flex min-h-svh flex-1 flex-col lg:flex-row">
      <WorkspaceSidebar workspaceId={workspaceId} />
      <SidebarMobile workspaceId={workspaceId} />
      <div className="flex min-w-0 flex-1 flex-col bg-background">
        <main className="flex-1">{children}</main>
      </div>
    </div>
  );
}
