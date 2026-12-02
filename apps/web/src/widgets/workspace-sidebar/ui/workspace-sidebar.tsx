"use client";

import { useSession, useWorkspacesControllerFindMine } from "@/shared/api";
import { cn } from "@/shared/lib/utils";
import { Logo } from "@/shared/ui/logo";

import { SidebarFooter } from "./sidebar-footer";
import { SidebarNav } from "./sidebar-nav";
import { WorkspaceSwitcherMenu } from "./workspace-switcher-menu";

interface WorkspaceSidebarContentProps {
  workspaceId: string;
}

/**
 * Содержимое сайдбара: одно и то же в `aside` на десктопе и в `Sheet`
 * на узких экранах.
 */
function WorkspaceSidebarContent({
  workspaceId,
}: WorkspaceSidebarContentProps) {
  const session = useSession();
  const workspaces = useWorkspacesControllerFindMine();
  const currentWorkspace = workspaces.data?.find(
    (workspace) => workspace.id === workspaceId,
  );
  const otherWorkspace = workspaces.data?.find(
    (workspace) => workspace.id !== workspaceId,
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 bg-sidebar p-3">
      <Logo className="px-2 text-sidebar-foreground" />

      <WorkspaceSwitcherMenu
        workspaces={workspaces.data ?? []}
        currentWorkspace={currentWorkspace}
        isLoading={workspaces.isPending}
        isError={workspaces.isError}
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <SidebarNav />
      </div>

      <SidebarFooter
        workspaceId={workspaceId}
        userName={session.data?.name}
        otherWorkspaceName={otherWorkspace?.name}
      />
    </div>
  );
}

interface WorkspaceSidebarProps extends WorkspaceSidebarContentProps {
  className?: string;
}

/** Сайдбар пространства: тёмная панель слева от контента на `lg` и шире. */
function WorkspaceSidebar({ className, ...props }: WorkspaceSidebarProps) {
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-svh w-[15.625rem] shrink-0 lg:block",
        className,
      )}
    >
      <WorkspaceSidebarContent {...props} />
    </aside>
  );
}

export { WorkspaceSidebar, WorkspaceSidebarContent };
export type { WorkspaceSidebarProps, WorkspaceSidebarContentProps };
