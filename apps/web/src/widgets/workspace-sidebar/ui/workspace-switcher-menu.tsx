"use client";

import { CheckIcon, PlusCircleIcon } from "lucide-react";
import { useRouter } from "next/navigation";

import type { Workspace } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Typography } from "@/shared/ui/typography";
import { WorkspaceSwitcher } from "@/shared/ui/workspace-switcher";

type WorkspaceSwitcherMenuProps = {
  /** Пространства пользователя из `GET /api/workspaces`. */
  workspaces: Workspace[];
  /** Пространство открытой страницы: помечается галочкой в списке. */
  currentWorkspace?: Workspace;
  isLoading?: boolean;
  isError?: boolean;
  className?: string;
};

/**
 * Переключатель пространств в сайдбаре (`menu_example.png`): список пространств
 * пользователя и пункт «Создать пространство». Выход — в меню карточки
 * пользователя в футере сайдбара.
 */
function WorkspaceSwitcherMenu(props: WorkspaceSwitcherMenuProps) {
  const { workspaces, currentWorkspace, isLoading, isError, className } = props;

  const router = useRouter();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<WorkspaceSwitcher className={className} />}>
        {currentWorkspace?.name ?? "Пространства"}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="bg-sidebar-switcher text-sidebar-foreground ring-sidebar-border"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-sidebar-muted-foreground">
            Пространства
          </DropdownMenuLabel>

          {isLoading ? (
            <Typography
              as="p"
              variant="body-small"
              className="px-1.5 py-2 text-sidebar-muted-foreground"
            >
              Загружаем пространства…
            </Typography>
          ) : null}

          {!isLoading && isError ? (
            <Typography
              as="p"
              variant="body-small"
              className="px-1.5 py-2 text-sidebar-muted-foreground"
            >
              Не удалось загрузить пространства
            </Typography>
          ) : null}

          {!isLoading && !isError && workspaces.length === 0 ? (
            <Typography
              as="p"
              variant="body-small"
              className="px-1.5 py-2 text-sidebar-muted-foreground"
            >
              Пока нет пространств
            </Typography>
          ) : null}

          {workspaces.map((workspace) => {
            const isCurrent = workspace.id === currentWorkspace?.id;

            return (
              <DropdownMenuItem
                key={workspace.id}
                className="text-sidebar-item-foreground focus:bg-sidebar-accent focus:text-sidebar-accent-foreground"
                aria-current={isCurrent ? "true" : undefined}
                onClick={() => {
                  if (!isCurrent) {
                    router.push(ROUTES.workspaceMembers(workspace.id));
                  }
                }}
              >
                <span className="min-w-0 flex-1 truncate">
                  {workspace.name}
                </span>
                {isCurrent ? (
                  <CheckIcon
                    aria-hidden
                    className="size-4 shrink-0 text-sidebar-primary"
                  />
                ) : null}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>

        <DropdownMenuSeparator className="bg-sidebar-border" />
        <DropdownMenuItem
          className="text-sidebar-item-foreground focus:bg-sidebar-accent focus:text-sidebar-accent-foreground"
          onClick={() => router.push(ROUTES.CREATE_WORKSPACE)}
        >
          <PlusCircleIcon aria-hidden />
          Создать пространство
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { WorkspaceSwitcherMenu };
export type { WorkspaceSwitcherMenuProps };
