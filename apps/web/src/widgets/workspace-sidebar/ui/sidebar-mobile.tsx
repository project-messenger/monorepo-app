"use client";

import { MenuIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";

import { Button } from "@/shared/ui/button";
import { LogoLink } from "@/shared/ui/logo-link";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/shared/ui/sheet";

import { WorkspaceSidebarContent } from "./workspace-sidebar";

type SidebarMobileProps = {
  workspaceId: string;
};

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
  const { workspaceId } = props;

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
          className="w-[17rem] gap-0 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">Меню пространства</SheetTitle>
          <div
            className="h-full"
            onClick={closeOnLinkClick(() => setOpen(false))}
          >
            <WorkspaceSidebarContent workspaceId={workspaceId} />
          </div>
        </SheetContent>
      </Sheet>

      <LogoLink className="rounded-sm text-sidebar-foreground" />
    </div>
  );
}

export { SidebarMobile };
export type { SidebarMobileProps };
