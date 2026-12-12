"use client";

import { cn } from "@/shared/lib/utils";
import { Logo } from "@/shared/ui/logo";

import { canCreateProject } from "../model/sidebar-access";
import { useWorkspaceSidebarData } from "../model/use-workspace-sidebar-data";

import { SidebarFooter } from "./sidebar-footer";
import { SidebarNav } from "./sidebar-nav";
import { WorkspaceSwitcherMenu } from "./workspace-switcher-menu";

type WorkspaceSidebarContentProps = {
  workspaceId: string;
};

/**
 * Содержимое сайдбара: одно и то же в `aside` на десктопе и в `Sheet`
 * на узких экранах.
 */
function WorkspaceSidebarContent(props: WorkspaceSidebarContentProps) {
  const { workspaceId } = props;

  const {
    userName,
    workspaces,
    isLoading,
    isError,
    currentWorkspace,
    otherWorkspaceName,
  } = useWorkspaceSidebarData(workspaceId);
  const canCreate = canCreateProject(currentWorkspace?.role);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 bg-sidebar p-3">
      <Logo className="px-2 text-sidebar-foreground" />

      <WorkspaceSwitcherMenu
        workspaces={workspaces}
        currentWorkspace={currentWorkspace}
        isLoading={isLoading}
        isError={isError}
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <SidebarNav workspaceId={workspaceId} canCreate={canCreate} />
      </div>

      <SidebarFooter
        workspaceId={workspaceId}
        userName={userName}
        otherWorkspaceName={otherWorkspaceName}
      />
    </div>
  );
}

type WorkspaceSidebarProps = WorkspaceSidebarContentProps & {
  className?: string;
};

/** Сайдбар пространства: тёмная панель слева от контента на `lg` и шире. */
function WorkspaceSidebar(props: WorkspaceSidebarProps) {
  const { className, ...rest } = props;

  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-svh w-[15.625rem] shrink-0 lg:block",
        className,
      )}
    >
      <WorkspaceSidebarContent {...rest} />
    </aside>
  );
}

export { WorkspaceSidebar, WorkspaceSidebarContent };
export type { WorkspaceSidebarProps, WorkspaceSidebarContentProps };
