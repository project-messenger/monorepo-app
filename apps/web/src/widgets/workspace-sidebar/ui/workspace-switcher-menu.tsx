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
import { workspaceSwitcherStatus } from "../config/switcher-status";

type WorkspaceSwitcherStatus = ReturnType<typeof workspaceSwitcherStatus>;

const MENU_ITEM_CLASS_NAME =
  "text-sidebar-item-foreground focus:bg-sidebar-accent focus:text-sidebar-accent-foreground";
const STATUS_TEXT_CLASS_NAME = "px-1.5 py-2 text-sidebar-muted-foreground";

const SWITCHER_STATUS_TEXT: Record<
  Exclude<WorkspaceSwitcherStatus, "ready">,
  string
> = {
  loading: "Загружаем пространства…",
  error: "Не удалось загрузить пространства.",
  empty: "Пока нет пространств",
};

type WorkspaceMenuItemProps = {
  workspace: Workspace;
  isCurrent: boolean;
  disabled?: boolean;
  onSelect: (workspaceId: string) => void;
};

type WorkspaceSwitcherMenuProps = {
  /** Пространства пользователя из `GET /api/workspaces`. */
  workspaces: Workspace[];
  /** Пространство открытой страницы: помечается галочкой в списке. */
  currentWorkspace?: Workspace;
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string;
  className?: string;
  navigationDisabled?: boolean;
  onRetry?: () => void;
};

function SwitcherStatusText(props: {
  children: string;
  role?: "status" | "alert";
}) {
  const { children, role } = props;
  return (
    <Typography
      as="p"
      variant="body-small"
      className={STATUS_TEXT_CLASS_NAME}
      role={role}
    >
      {children}
    </Typography>
  );
}

function WorkspaceMenuItem(props: WorkspaceMenuItemProps) {
  const { workspace, isCurrent, onSelect, disabled } = props;

  return (
    <DropdownMenuItem
      className={MENU_ITEM_CLASS_NAME}
      aria-current={isCurrent ? "true" : undefined}
      disabled={disabled}
      onClick={() => {
        if (!isCurrent) {
          onSelect(workspace.id);
        }
      }}
    >
      <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
      {isCurrent && (
        <CheckIcon
          aria-hidden
          className="size-4 shrink-0 text-sidebar-primary"
        />
      )}
    </DropdownMenuItem>
  );
}

/**
 * Переключатель пространств в сайдбаре (`menu_example.png`): список пространств
 * пользователя и пункт «Создать пространство». Выход — в меню карточки
 * пользователя в футере сайдбара.
 */
function WorkspaceSwitcherMenu(props: WorkspaceSwitcherMenuProps) {
  const {
    workspaces,
    currentWorkspace,
    isLoading,
    isError,
    errorMessage,
    className,
    navigationDisabled,
    onRetry,
  } = props;

  const router = useRouter();
  const status = workspaceSwitcherStatus({
    isLoading: isLoading ?? false,
    isError: isError ?? false,
    workspacesLength: workspaces.length,
  });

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

          {status === "ready" ? (
            workspaces.map((workspace) => (
              <WorkspaceMenuItem
                key={workspace.id}
                workspace={workspace}
                isCurrent={workspace.id === currentWorkspace?.id}
                disabled={navigationDisabled}
                onSelect={(id) => router.push(ROUTES.workspaceMembers(id))}
              />
            ))
          ) : (
            <SwitcherStatusText role={status === "error" ? "alert" : "status"}>
              {status === "error" && errorMessage
                ? errorMessage
                : SWITCHER_STATUS_TEXT[status]}
            </SwitcherStatusText>
          )}
          {status === "error" && onRetry && (
            <DropdownMenuItem
              aria-label="Повторить загрузку пространств"
              className={MENU_ITEM_CLASS_NAME}
              onClick={onRetry}
            >
              Повторить
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>

        <DropdownMenuSeparator className="bg-sidebar-border" />
        <DropdownMenuItem
          className={MENU_ITEM_CLASS_NAME}
          disabled={navigationDisabled}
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
