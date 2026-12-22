import type { ReactNode } from "react";
import { PlusIcon } from "lucide-react";
import NextLink from "next/link";
import { usePathname } from "next/navigation";

import { useChannelsControllerFindAll } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { cn } from "@/shared/lib/utils";
import { Link } from "@/shared/ui/link";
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

const LOADING_TEXT = "Загрузка…";
const ERROR_TEXT = "Не удалось загрузить";
const CHANNELS_LOADING_TEXT = "Загружаем каналы…";
const CHANNELS_ERROR_TEXT = "Не удалось загрузить каналы";
const STATUS_ROW_CLASSNAME = "px-2 py-1.5";
const NESTED_STATUS_CLASSNAME = "py-1 pr-2 pl-7";
const TOP_LEVEL_LINK_CLASSNAME = "pl-2";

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
  const channelsQuery = useChannelsControllerFindAll(workspaceId, project.id);
  const channels = channelsQuery.data ?? [];

  return (
    <li className="flex flex-col gap-0.5">
      <NavLink
        href={project.href}
        isCurrent={isSamePath(pathname, project.href)}
        className={TOP_LEVEL_LINK_CLASSNAME}
      >
        {project.label}
      </NavLink>

      <ul className="flex flex-col gap-0.5">
        {channelsQuery.isPending && (
          <li>
            <Typography
              as="span"
              role="status"
              variant="body-small"
              className={`block ${NESTED_STATUS_CLASSNAME} text-sidebar-muted-foreground`}
            >
              {CHANNELS_LOADING_TEXT}
            </Typography>
          </li>
        )}
        {channelsQuery.isError && (
          <li>
            <Typography
              as="span"
              role="alert"
              variant="body-small"
              className={`block ${NESTED_STATUS_CLASSNAME} text-destructive`}
            >
              {CHANNELS_ERROR_TEXT}
            </Typography>
          </li>
        )}
        {channels.map((channel) => {
          const href = ROUTES.workspaceProjectChannel(
            workspaceId,
            project.id,
            channel.id,
          );
          return (
            <li key={channel.id}>
              <NavLink
                href={href}
                isCurrent={isSamePath(pathname, href)}
              >{`# ${channel.name}`}</NavLink>
            </li>
          );
        })}
        <li>
          <NavLink
            href={ROUTES.workspaceProjectBoard(workspaceId, project.id)}
            isCurrent={isSamePath(
              pathname,
              ROUTES.workspaceProjectBoard(workspaceId, project.id),
            )}
          >
            Доска задач
          </NavLink>
        </li>
        {project.role === "project_admin" && (
          <li>
            <NavLink
              href={ROUTES.workspaceProjectGithub(workspaceId, project.id)}
              isCurrent={isSamePath(
                pathname,
                ROUTES.workspaceProjectGithub(workspaceId, project.id),
              )}
            >
              GitHub
            </NavLink>
          </li>
        )}
      </ul>
    </li>
  );
}

type DirectMessagesSectionProps = {
  workspaceId: string;
  pathname: string | null;
  data: SidebarNavSectionData;
};

function DirectMessagesSection(props: DirectMessagesSectionProps) {
  const { workspaceId, pathname, data } = props;
  const { section, status } = data;
  const isLoading = status === "loading";
  const isError = status === "error";
  const isReady = status === "ready";
  const actionHref = visibleActionHref(section, workspaceId, false);
  const hasItems = isReady && section.items.length > 0;

  return (
    <div className="flex flex-col">
      {section.label !== undefined && (
        <NavSectionLabel section={section} actionHref={actionHref} />
      )}
      {isLoading && (
        <Typography
          role="status"
          variant="body-small"
          className={`${STATUS_ROW_CLASSNAME} text-sidebar-muted-foreground`}
        >
          {LOADING_TEXT}
        </Typography>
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
          {section.items.map((item) => (
            <li key={item.id}>
              <NavLink
                href={item.href}
                isCurrent={isSamePath(pathname, item.href)}
                className={TOP_LEVEL_LINK_CLASSNAME}
              >
                {item.label}
              </NavLink>
            </li>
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
};

/** Разделы сайдбара из API: проекты с вложенными пунктами и личные сообщения. */
function SidebarNav(props: SidebarNavProps) {
  const { workspaceId, canCreate } = props;
  const pathname = usePathname();
  const { projects, directMessages } = useSidebarNavData(workspaceId);

  return (
    <nav aria-label="Разделы пространства" className="flex flex-col gap-0.5">
      <ProjectSection
        workspaceId={workspaceId}
        pathname={pathname}
        projects={projects}
        canShowAction={canCreate}
      />
      {directMessages !== null && (
        <DirectMessagesSection
          workspaceId={workspaceId}
          pathname={pathname}
          data={directMessages}
        />
      )}
    </nav>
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
        <Typography
          role="status"
          variant="body-small"
          className={`${STATUS_ROW_CLASSNAME} text-sidebar-muted-foreground`}
        >
          {LOADING_TEXT}
        </Typography>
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

export { SidebarNav };
