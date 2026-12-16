"use client";

import { MenuIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";

import { Button } from "@/shared/ui/button";
import { LogoLink } from "@/shared/ui/logo-link";
import NextLink from "next/link";
import { Logo } from "@/shared/ui/logo";
import { ROUTES } from "@/shared/config";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/shared/ui/sheet";

import { WorkspaceSidebarContent } from "./workspace-sidebar";
import type { WorkspaceSidebarContentProps } from "./workspace-sidebar";

type SidebarMobileProps = WorkspaceSidebarContentProps;

/** Клик по ссылке внутри меню закрывает его, чтобы не оставаться поверх страницы. */
function closeOnLinkClick(close: () => void) {
  return (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("a")) {
      close();
    }
  };
}

/**
 * Узкие экраны: шапка с логотипом и кнопкой, открывающей сайдбар в `Sheet`.
 */
function SidebarMobile(props: SidebarMobileProps) {
  const { mode } = props;

  const [open, setOpen] = useState(false);

  return (
    <div className="flex items-center gap-2 border-b border-sidebar-border bg-sidebar px-3 py-2 lg:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-sidebar-foreground hover:bg-sidebar-accent"
            />
          }
        >
          <MenuIcon />
          <span className="sr-only">Открыть меню</span>
        </SheetTrigger>
        <SheetContent
          side="left"
          showCloseButton={false}
          className="w-68 gap-0 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">
            {mode === "overview" ? "Меню обзора" : "Меню пространства"}
          </SheetTitle>
          <div
            className="h-full"
            onClick={closeOnLinkClick(() => setOpen(false))}
          >
            <WorkspaceSidebarContent
              {...props}
              onNavigate={() => setOpen(false)}
            />
          </div>
        </SheetContent>
      </Sheet>

      {mode === "overview" && (
        <NextLink
          href={ROUTES.OVERVIEW}
          className="rounded-sm text-sidebar-foreground outline-none focus-visible:ring-3 focus-visible:ring-sidebar-ring"
        >
          <Logo />
        </NextLink>
      )}
      {mode !== "overview" && (
        <LogoLink className="rounded-sm text-sidebar-foreground" />
      )}
    </div>
  );
}

export { SidebarMobile };
export type { SidebarMobileProps };
