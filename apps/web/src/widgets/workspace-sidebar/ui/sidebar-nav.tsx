import { PlusIcon } from "lucide-react";

import { ROUTES } from "@/shared/config";
import { cn } from "@/shared/lib/utils";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import type {
  SidebarNavSection,
  SidebarSectionAction,
} from "../config/nav-sections";
import { useSidebarNavData } from "../model/use-sidebar-nav-data";
import { SidebarDirectMessages } from "./sidebar-direct-messages";

const LOADING_TEXT = "Загрузка…";
const ERROR_TEXT = "Не удалось загрузить";
const NAV_ITEM_CLASSNAME =
  "flex h-[2.125rem] w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sidebar-item-foreground hover:bg-sidebar-accent";
const STATUS_ROW_CLASSNAME = "px-2 py-1.5";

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

type SidebarNavProps = {
  workspaceId: string;
  /** Текущий пользователь может создавать проекты в пространстве. */
  canCreate: boolean;
  /** Текущий пользователь имеет доступ к пространству. */
  canViewDirectMessages: boolean;
  /** Обработчик программной навигации из сайдбара. */
  onNavigate?: () => void;
};

/** Разделы сайдбара: проекты и личные переписки. */
function SidebarNav(props: SidebarNavProps) {
  const { workspaceId, canCreate, canViewDirectMessages, onNavigate } = props;
  const { projects } = useSidebarNavData(workspaceId);
  const sections = [projects];

  return (
    <nav aria-label="Разделы пространства" className="flex flex-col gap-0.5">
      {sections.map((data) => {
        const { section, status } = data;
        const isLoading = status === "loading";
        const isError = status === "error";
        const isReady = status === "ready";
        const canShowAction = canCreate;
        const actionHref = visibleActionHref(
          section,
          workspaceId,
          canShowAction,
        );
        const hasLabel = section.label !== undefined;
        const hasItems = isReady && section.items.length > 0;

        return (
          <div key={section.id} className="flex flex-col">
            {hasLabel && (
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
            {hasItems &&
              section.items.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  variant="sidebar"
                  className={NAV_ITEM_CLASSNAME}
                >
                  <Typography
                    as="span"
                    variant="body"
                    className="min-w-0 flex-1 truncate"
                  >
                    {item.label}
                  </Typography>
                </Link>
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
