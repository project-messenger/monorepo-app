import { ChevronRightIcon, PlusIcon } from "lucide-react";

import { cn } from "@/shared/lib/utils";
import { Typography } from "@/shared/ui/typography";

import {
  SIDEBAR_NAV_SECTIONS,
  type SidebarNavItem,
  type SidebarNavSection,
} from "../config/nav-sections";

type NavItemRowProps = {
  item: SidebarNavItem;
  nested?: boolean;
};

type NavSectionLabelProps = {
  section: SidebarNavSection;
};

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
          "flex h-[2.125rem] w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sidebar-item-foreground",
          nested && "pl-7",
        )}
      >
        {item.avatar ? (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-sidebar-item-foreground"
          />
        ) : null}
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
  const { section } = props;

  return (
    <div className="flex items-center justify-between px-2 pt-4 pb-1">
      <Typography
        as="span"
        variant="label-sidebar-section"
        className="text-sidebar-muted-foreground uppercase"
      >
        {section.label}
      </Typography>
      <PlusIcon aria-hidden className="size-3 text-sidebar-muted-foreground" />
    </div>
  );
}

/** Дерево разделов сайдбара из `config/nav-sections.ts`. */
function SidebarNav() {
  return (
    <nav aria-label="Разделы пространства" className="flex flex-col gap-0.5">
      {SIDEBAR_NAV_SECTIONS.map((section) => (
        <div key={section.id} className="flex flex-col">
          {section.label ? <NavSectionLabel section={section} /> : null}
          {section.items.map((item) => (
            <NavItemRow key={item.id} item={item} />
          ))}
        </div>
      ))}
    </nav>
  );
}

export { SidebarNav };
