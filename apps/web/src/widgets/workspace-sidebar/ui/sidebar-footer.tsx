"use client";

import type { ReactNode } from "react";
import { cva } from "class-variance-authority";
import { LogOutIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useLogout } from "@/features/auth";
import { ApiError, sessionQueryKey } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";
import { Button } from "@/shared/ui/button";

type SidebarFooterProps = {
  workspaceId?: string;
  /** Имя пользователя для карточки внизу сайдбара. */
  userName?: string;
  /** Название второго пространства для строки «Ещё пространство». */
  otherWorkspaceName?: string;
};

const FOOTER_MUTED_CLASS_NAME = "text-sidebar-muted-foreground";
const USER_MENU_BUTTON_CLASS_NAME =
  "flex h-[2.125rem] w-full items-center gap-2 rounded-lg px-2 text-left transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-sidebar-ring/50";

const SIDEBAR_FOOTER_LOGOUT_ERROR = "Не удалось выйти, попробуйте ещё раз";
const footerVariants = cva("flex flex-col", {
  variants: {
    overview: {
      true: "gap-3",
      false: "gap-2 border-t border-sidebar-border pt-3",
    },
  },
});

function useSidebarFooter(workspaceId: string | undefined) {
  const logout = useLogout();
  const client = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const membersHref = workspaceId
    ? ROUTES.workspaceMembers(workspaceId)
    : undefined;
  const isMembersCurrent = pathname === membersHref;

  // Ошибку выхода иначе никто не увидит: пользователь остался бы на странице,
  // считая, что уже вышел.
  const handleLogout = () => {
    logout.mutate(undefined, {
      onError: (error) => {
        if (error instanceof ApiError && error.status === 401) {
          // TODO(KAN-68): объединить с согласованным общим обработчиком истёкшей сессии.
          client.removeQueries({
            predicate: (query) => query.queryKey[0] !== sessionQueryKey[0],
          });
          client.setQueryData(sessionQueryKey, null);
          router.replace(ROUTES.LOGIN);
          return;
        }
        toast.error(SIDEBAR_FOOTER_LOGOUT_ERROR);
      },
    });
  };

  return { membersHref, isMembersCurrent, handleLogout };
}

function FooterSeparator() {
  return (
    <Typography
      as="span"
      variant="body-small"
      aria-hidden
      className={FOOTER_MUTED_CLASS_NAME}
    >
      ·
    </Typography>
  );
}

function FooterMutedText(props: {
  children: ReactNode;
  ariaDisabled?: boolean;
}) {
  return (
    <Typography
      as="span"
      variant="body-small"
      aria-disabled={props.ariaDisabled || undefined}
      className={FOOTER_MUTED_CLASS_NAME}
    >
      {props.children}
    </Typography>
  );
}

function OtherWorkspaceHint(props: { workspaceName: string }) {
  return (
    <Typography
      as="p"
      variant="body-small"
      className={`px-2 ${FOOTER_MUTED_CLASS_NAME}`}
    >
      Ещё пространство: {props.workspaceName}
    </Typography>
  );
}

function UserMenuTrigger(props: { userName?: string }) {
  return (
    <DropdownMenuTrigger
      render={<button type="button" className={USER_MENU_BUTTON_CLASS_NAME} />}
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
        {props.userName ?? "Профиль"}
      </Typography>
    </DropdownMenuTrigger>
  );
}

/**
 * Футер сайдбара: переходы по пространству, подсказка о втором пространстве
 * и карточка пользователя с выходом.
 */
function SidebarFooter(props: SidebarFooterProps) {
  const { workspaceId, userName, otherWorkspaceName } = props;
  const { membersHref, isMembersCurrent, handleLogout } =
    useSidebarFooter(workspaceId);

  return (
    <div className={footerVariants({ overview: !workspaceId })}>
      {membersHref && (
        <div className="flex items-center gap-1.5 px-2">
          <Link
            href={membersHref}
            variant="sidebar"
            aria-current={isMembersCurrent ? "page" : undefined}
          >
            Участники
          </Link>
          <FooterSeparator />
          {/* Страницы настроек пространства пока нет (docs/backlog/workspace-ui.md). */}
          <FooterMutedText ariaDisabled>Настройки</FooterMutedText>
        </div>
      )}
      {!workspaceId && (
        <Button
          disabled
          variant="ghost"
          className="justify-start text-sidebar-foreground"
        >
          Личные настройки
        </Button>
      )}
      {otherWorkspaceName && (
        <OtherWorkspaceHint workspaceName={otherWorkspaceName} />
      )}
      <DropdownMenu>
        <UserMenuTrigger userName={userName} />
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
