import { ChevronRightIcon, PlusIcon } from "lucide-react";

import { ROUTES } from "@/shared/config";
import { cn } from "@/shared/lib/utils";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import {
  SIDEBAR_NAV_SECTIONS,
  type SidebarNavItem,
  type SidebarNavSection,
  type SidebarSectionAction,
} from "../config/nav-sections";

import { SidebarDirectMessages } from "./sidebar-direct-messages";

type NavItemRowProps = {
  item: SidebarNavItem;
  nested?: boolean;
};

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

// Действие в заголовке секции показываем только тем, кому оно доступно.
function visibleActionHref(
  section: SidebarNavSection,
  workspaceId: string,
  canCreate: boolean,
): string | undefined {
  if (!canCreate) return undefined;
  if (section.action === undefined) return undefined;
  return sectionActionHref(section.action, workspaceId);
}

// Разделы без бэкенда: пункты на месте, но отключены (docs/backlog/workspace-ui.md).
function NavItemRow(props: NavItemRowProps) {
  const { item, nested } = props;

  return (
    <>
      <button
        type="button"
        disabled
        aria-disabled="true"
        className={cn(
          "flex h-8.5 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sidebar-item-foreground",
          nested && "pl-7",
        )}
      >
        {item.children ? (
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 transition-transform",
              item.expanded && "rotate-90",
            )}
          />
        ) : null}
        <Typography
          as="span"
          variant={nested ? "body-small" : "body"}
          className="min-w-0 flex-1 truncate"
        >
          {item.label}
        </Typography>
        {item.count !== undefined ? (
          <Typography
            as="span"
            variant="caption"
            className="shrink-0 text-sidebar-primary tabular-nums"
          >
            {item.count}
          </Typography>
        ) : null}
      </button>

      {item.expanded && item.children ? (
        <div className="flex flex-col">
          {item.children.map((child) => (
            <NavItemRow key={child.id} item={child} nested />
          ))}
        </div>
      ) : null}
    </>
  );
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

type SidebarNavProps = {
  workspaceId: string;
  /** Текущий пользователь может создавать проекты в пространстве. */
  canCreate: boolean;
  /** Текущий пользователь имеет доступ к пространству. */
  canViewDirectMessages: boolean;
  /** Обработчик программной навигации из сайдбара. */
  onNavigate?: () => void;
};

/** Дерево разделов сайдбара */
function SidebarNav(props: SidebarNavProps) {
  const { workspaceId, canCreate, canViewDirectMessages, onNavigate } = props;

  return (
    <nav aria-label="Разделы пространства" className="flex flex-col gap-0.5">
      {SIDEBAR_NAV_SECTIONS.map((section) => {
        const actionHref = visibleActionHref(section, workspaceId, canCreate);

        return (
          <div key={section.id} className="flex flex-col">
            {section.label ? (
              <NavSectionLabel section={section} actionHref={actionHref} />
            ) : null}
            {section.items.map((item) => (
              <NavItemRow key={item.id} item={item} />
            ))}
          </div>
        );
      })}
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
