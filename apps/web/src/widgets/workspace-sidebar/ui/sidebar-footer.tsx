"use client";

import { LogOutIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { toast } from "sonner";

import { useLogout } from "@/features/auth";
import { ROUTES } from "@/shared/config";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Typography } from "@/shared/ui/typography";

type SidebarFooterProps = {
  workspaceId: string;
  /** Имя пользователя для карточки внизу сайдбара. */
  userName?: string;
  /** Название второго пространства для строки «Ещё пространство». */
  otherWorkspaceName?: string;
};

/**
 * Футер сайдбара: переходы по пространству, подсказка о втором пространстве
 * и карточка пользователя с выходом.
 */
function SidebarFooter(props: SidebarFooterProps) {
  const { workspaceId, userName, otherWorkspaceName } = props;

  const logout = useLogout();
  const pathname = usePathname();
  const membersHref = ROUTES.workspaceMembers(workspaceId);

  // Ошибку выхода иначе никто не увидит: пользователь остался бы на странице,
  // считая, что уже вышел.
  const handleLogout = () => {
    logout.mutate(undefined, {
      onError: () => toast.error("Не удалось выйти, попробуйте ещё раз"),
    });
  };

  return (
    <div className="flex flex-col gap-2 border-t border-sidebar-border pt-3">
      <div className="flex items-center gap-1.5 px-2">
        <Link
          href={membersHref}
          aria-current={pathname === membersHref ? "page" : undefined}
          className="rounded-sm text-body text-sidebar-primary transition-colors hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-ring"
        >
          Участники
        </Link>
        <Typography
          as="span"
          variant="body-small"
          aria-hidden
          className="text-sidebar-muted-foreground"
        >
          ·
        </Typography>
        {/* Страницы настроек пространства пока нет (docs/backlog/workspace-ui.md). */}
        <Typography
          as="span"
          aria-disabled="true"
          variant="body-small"
          className="text-sidebar-muted-foreground"
        >
          Настройки
        </Typography>
      </div>

      {otherWorkspaceName ? (
        <Typography
          as="p"
          variant="body-small"
          className="px-2 text-sidebar-muted-foreground"
        >
          Ещё пространство: {otherWorkspaceName}
        </Typography>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="flex h-[2.125rem] w-full items-center gap-2 rounded-lg px-2 text-left transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-sidebar-ring/50"
            />
          }
        >
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-sidebar-primary"
          />
          <Typography
            as="span"
            variant="body"
            className="min-w-0 flex-1 truncate text-sidebar-foreground"
          >
            {userName ?? "Профиль"}
          </Typography>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="top"
          className="bg-sidebar-switcher text-sidebar-foreground ring-sidebar-border"
        >
          <DropdownMenuItem
            className="text-sidebar-item-foreground focus:bg-sidebar-accent focus:text-sidebar-accent-foreground"
            onClick={handleLogout}
          >
            <LogOutIcon aria-hidden />
            Выйти
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export { SidebarFooter };
export type { SidebarFooterProps };
