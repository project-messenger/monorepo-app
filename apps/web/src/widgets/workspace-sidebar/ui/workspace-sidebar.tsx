"use client";

import { cva } from "class-variance-authority";
import { cn } from "@/shared/lib/utils";
import { Logo } from "@/shared/ui/logo";
import NextLink from "next/link";
import { ROUTES } from "@/shared/config";
import { usePathname } from "next/navigation";
import { NavigationItem } from "@/shared/ui/navigation-item";
import { HouseIcon } from "lucide-react";

import { canCreateProject } from "../model/sidebar-access";
import { isSamePath } from "../lib/is-same-path";
import { useWorkspaceSidebarData } from "../model/use-workspace-sidebar-data";

import { SidebarFooter } from "./sidebar-footer";
import { SidebarNav } from "./sidebar-nav";
import { WorkspaceSwitcherMenu } from "./workspace-switcher-menu";

type WorkspaceSidebarContentProps = (
  | { mode?: "workspace"; workspaceId: string }
  | { mode: "overview"; workspaceId?: never }
) & {
  onNavigate?: () => void;
};

const sidebarContentVariants = cva("flex h-full min-h-0 flex-col bg-sidebar", {
  variants: { mode: { workspace: "gap-4 p-3", overview: "gap-6 px-4 py-6" } },
});
const sidebarVariants = cva("sticky top-0 hidden h-svh shrink-0 lg:block", {
  variants: { mode: { workspace: "w-62.5", overview: "w-60" } },
  defaultVariants: { mode: "workspace" },
});

/**
 * Содержимое сайдбара: одно и то же в `aside` на десктопе и в `Sheet`
 * на узких экранах.
 */
function WorkspaceSidebarContent(props: WorkspaceSidebarContentProps) {
  const { workspaceId, mode = "workspace", onNavigate } = props;
  const overview = mode === "overview";
  const pathname = usePathname();

  const {
    hasSession,
    userName,
    workspaces,
    isLoading,
    isError,
    errorMessage,
    currentWorkspace,
    otherWorkspaceName,
    refetch,
  } = useWorkspaceSidebarData(workspaceId, overview);
  const canCreate = canCreateProject(currentWorkspace?.role);
  const canViewDirectMessages = hasSession && currentWorkspace !== undefined;
  const logoLinkClassName = cn(
    "inline-flex w-fit rounded-sm text-sidebar-foreground outline-none focus-visible:ring-3 focus-visible:ring-sidebar-ring",
    overview ? "ml-1.5" : "px-2",
  );

  return (
    <div className={sidebarContentVariants({ mode })}>
      <NextLink href={ROUTES.LANDING} className={logoLinkClassName}>
        <Logo />
      </NextLink>

      <nav aria-label="Общая навигация" className="shrink-0">
        <NavigationItem
          render={<NextLink href={ROUTES.HOME} />}
          variant={isSamePath(pathname, ROUTES.HOME) ? "selected" : "default"}
          className="shrink-0 pl-2"
          onClick={onNavigate}
        >
          <HouseIcon aria-hidden />
          Главная
        </NavigationItem>
      </nav>

      <WorkspaceSwitcherMenu
        workspaces={workspaces}
        currentWorkspace={currentWorkspace}
        isLoading={isLoading}
        isError={isError}
        errorMessage={errorMessage}
        onRetry={() => void refetch()}
      />

      <div className="min-h-0 flex-1 scrollbar-thin scrollbar-thumb-sidebar-muted-foreground scrollbar-track-transparent overflow-y-auto">
        {!overview && workspaceId !== undefined && (
          <SidebarNav
            workspaceId={workspaceId}
            canCreate={canCreate}
            canViewDirectMessages={canViewDirectMessages}
            onNavigate={onNavigate}
          />
        )}
      </div>

      <SidebarFooter
        workspaceId={workspaceId}
        userName={userName}
        otherWorkspaceName={overview ? undefined : otherWorkspaceName}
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
    <aside className={cn(sidebarVariants({ mode: rest.mode }), className)}>
      <WorkspaceSidebarContent {...rest} />
    </aside>
  );
}

export { WorkspaceSidebar, WorkspaceSidebarContent };
export type { WorkspaceSidebarProps, WorkspaceSidebarContentProps };
