import type { ReactNode } from "react";

import { AuthGuard } from "@/features/auth";
import { SidebarMobile, WorkspaceSidebar } from "@/widgets/workspace-sidebar";

type WorkspaceLayoutProps = {
  workspaceId: string;
  children: ReactNode;
};

/** Каркас страниц пространства: сайдбар слева, контент справа. */
function WorkspaceLayout(props: WorkspaceLayoutProps) {
  const { workspaceId, children } = props;

  return (
    <AuthGuard mode="protected" fullHeight>
      <div className="flex min-h-svh flex-1 flex-col lg:flex-row">
        <WorkspaceSidebar workspaceId={workspaceId} />
        <SidebarMobile workspaceId={workspaceId} />
        <div className="flex min-w-0 flex-1 flex-col bg-background">
          <main className="flex-1">{children}</main>
        </div>
      </div>
    </AuthGuard>
  );
}

export { WorkspaceLayout };
