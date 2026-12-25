import type { ReactNode } from "react";
import { PlusIcon } from "lucide-react";
import NextLink from "next/link";
import { usePathname } from "next/navigation";

import { ROUTES } from "@/shared/config";
import { cn } from "@/shared/lib/utils";
import { Link } from "@/shared/ui/link";
import { Loader } from "@/shared/ui/loader";
import { NavigationItem } from "@/shared/ui/navigation-item";
import { Typography } from "@/shared/ui/typography";

import type {
  SidebarNavSection,
  SidebarProjectItem,
  SidebarSectionAction,
} from "../config/nav-sections";
import {
  useSidebarNavData,
  type SidebarNavSectionData,
} from "../model/use-sidebar-nav-data";
import { SidebarDirectMessages } from "./sidebar-direct-messages";

const ERROR_TEXT = "Не удалось загрузить";
const STATUS_ROW_CLASSNAME = "px-2 py-1.5";
const TOP_LEVEL_LINK_CLASSNAME = "pl-2";
// Временные пункты задач до появления навигации доски (KAN-120).
const PROJECT_TASKS_LABEL = "Задачи";
const PROJECT_NEW_TASK_LABEL = "Создать задачу";

type NavLinkProps = {
  href: string;
  isCurrent: boolean;
  className?: string;
  children: ReactNode;
};

/** Пункт навигации: подсвечивается и получает aria-current на своей странице. */
function NavLink(props: NavLinkProps) {
  const { href, isCurrent, className, children } = props;
  return (
    <NavigationItem
      render={<NextLink href={href} />}
      variant={isCurrent ? "selected" : "default"}
      className={className}
    >
      {children}
    </NavigationItem>
  );
}

function isSamePath(pathname: string | null, href: string): boolean {
  if (pathname === null) return false;
  const normalize = (value: string) =>
    value.length > 1 && value.endsWith("/") ? value.slice(0, -1) : value;
  return normalize(pathname) === normalize(href);
}

type NavSectionLabelProps = {
  section: SidebarNavSection;
  actionHref: string | undefined;
};

// Ссылка для действия-иконки в заголовке секции; `undefined` — действия нет.
function sectionActionHref(
  action: SidebarSectionAction,
  workspaceId: string,
): string | undefined {
  if (action.id === "create-project")
    return ROUTES.workspaceNewProject(workspaceId);
  return undefined;
}

// Действие в заголовке секции показываем тем, кому оно доступно,
// независимо от загрузки списка.
function visibleActionHref(
  section: SidebarNavSection,
  workspaceId: string,
  canShowAction: boolean,
): string | undefined {
  if (!canShowAction) return undefined;
  if (section.action === undefined) return undefined;
  return sectionActionHref(section.action, workspaceId);
}

function NavSectionLabel(props: NavSectionLabelProps) {
  const { section, actionHref } = props;
  const showsAction = actionHref !== undefined && section.action !== undefined;
  const actionLabel = section.action ? section.action.label : undefined;

  return (
    <div
      className={cn(
        "px-2 pt-4 pb-1",
        showsAction && "flex items-center justify-between gap-2",
      )}
    >
      <Typography
        as="span"
        variant="label-sidebar-section"
        className="text-sidebar-muted-foreground uppercase"
      >
        {section.label}
      </Typography>
      {showsAction && (
        <Link
          href={actionHref}
          variant="sidebar"
          aria-label={actionLabel}
          className="flex size-6 items-center justify-center rounded-md hover:bg-sidebar-accent"
        >
          <PlusIcon aria-hidden className="size-4" />
        </Link>
      )}
    </div>
  );
}

type ProjectNavItemProps = {
  workspaceId: string;
  pathname: string | null;
  project: SidebarProjectItem;
};

function ProjectNavItem(props: ProjectNavItemProps) {
  const { workspaceId, pathname, project } = props;
  const tasksHref = ROUTES.workspaceProjectTasks(workspaceId, project.id);
  const newTaskHref = ROUTES.workspaceProjectNewTask(workspaceId, project.id);
  const isProjectMember = project.role !== null;
  const isProjectAdmin = project.role === "project_admin";
  const isTasksCurrent = isSamePath(pathname, tasksHref);
  const isNewTaskCurrent = isSamePath(pathname, newTaskHref);
  const githubHref = ROUTES.workspaceProjectGithub(workspaceId, project.id);

  return (
    <li className="flex flex-col gap-0.5">
      <NavLink
        href={project.href}
        isCurrent={isSamePath(pathname, project.href)}
        className={TOP_LEVEL_LINK_CLASSNAME}
      >
        <span className="min-w-0 flex-1 truncate">{project.label}</span>
      </NavLink>

      {isProjectMember && (
        <ul className="flex flex-col gap-0.5">
          <li>
            <NavLink href={tasksHref} isCurrent={isTasksCurrent}>
              {PROJECT_TASKS_LABEL}
            </NavLink>
          </li>
          <li>
            <NavLink href={newTaskHref} isCurrent={isNewTaskCurrent}>
              {PROJECT_NEW_TASK_LABEL}
            </NavLink>
          </li>
          {isProjectAdmin && (
            <li>
              <NavLink
                href={githubHref}
                isCurrent={isSamePath(pathname, githubHref)}
              >
                GitHub
              </NavLink>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

type ProjectSectionProps = {
  workspaceId: string;
  pathname: string | null;
  projects: SidebarNavSectionData<SidebarProjectItem>;
  canShowAction: boolean;
};

function ProjectSection(props: ProjectSectionProps) {
  const { workspaceId, pathname, projects, canShowAction } = props;
  const { section, status } = projects;
  const isLoading = status === "loading";
  const isError = status === "error";
  const isReady = status === "ready";
  const actionHref = visibleActionHref(section, workspaceId, canShowAction);
  const hasItems = isReady && section.items.length > 0;

  return (
    <div className="flex flex-col">
      {section.label !== undefined && (
        <NavSectionLabel section={section} actionHref={actionHref} />
      )}
      {isLoading && (
        <Loader size="xs" className="py-1.5 text-sidebar-primary" />
      )}
      {isError && (
        <Typography
          role="alert"
          variant="body-small"
          className={`${STATUS_ROW_CLASSNAME} text-destructive`}
        >
          {ERROR_TEXT}
        </Typography>
      )}
      {hasItems && (
        <ul className="flex flex-col gap-0.5">
          {section.items.map((project) => (
            <ProjectNavItem
              key={project.id}
              workspaceId={workspaceId}
              pathname={pathname}
              project={project}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

type SidebarNavProps = {
  workspaceId: string;
  /** Текущий пользователь может создавать проекты в пространстве. */
  canCreate: boolean;
  /** Текущий пользователь имеет доступ к пространству. */
  canViewDirectMessages: boolean;
  /** Обработчик программной навигации из сайдбара. */
  onNavigate?: () => void;
};

/** Разделы сайдбара из API: проекты с вложенными пунктами и личные переписки. */
function SidebarNav(props: SidebarNavProps) {
  const { workspaceId, canCreate, canViewDirectMessages, onNavigate } = props;
  const pathname = usePathname();
  const { projects } = useSidebarNavData(workspaceId);

  return (
    <nav aria-label="Разделы пространства" className="flex flex-col gap-0.5">
      <ProjectSection
        workspaceId={workspaceId}
        pathname={pathname}
        projects={projects}
        canShowAction={canCreate}
      />
      {canViewDirectMessages && (
        <SidebarDirectMessages
          workspaceId={workspaceId}
          onNavigate={onNavigate}
        />
      )}
    </nav>
  );
}

export { SidebarNav };
