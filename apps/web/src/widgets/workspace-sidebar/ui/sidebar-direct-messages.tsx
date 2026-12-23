"use client";

import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useOpenDirectMessage } from "@/features/open-direct-message";

import { useConversationsControllerFindDirectMessages } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { NavigationItem } from "@/shared/ui/navigation-item";
import { Typography } from "@/shared/ui/typography";

import { NewDirectMessageDialog } from "./new-direct-message-dialog";

type SidebarDirectMessagesProps = {
  workspaceId: string;
  onNavigate?: () => void;
};

/** Раздел личных переписок текущего рабочего пространства. */
function SidebarDirectMessages(props: SidebarDirectMessagesProps) {
  const { workspaceId, onNavigate } = props;
  const pathname = usePathname();
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const openDirectMessage = useOpenDirectMessage();

  const directMessagesQuery = useConversationsControllerFindDirectMessages(
    workspaceId,
    {
      query: {
        meta: {
          directMessagesWorkspaceId: workspaceId,
        },
      },
    },
  );

  const directMessages = directMessagesQuery.data ?? [];

  const isLoading =
    directMessagesQuery.isPending ||
    (directMessagesQuery.isError && directMessagesQuery.isFetching);

  function handleDialogOpenChange(open: boolean) {
    if (openDirectMessage.isPending) {
      return;
    }

    openDirectMessage.reset();
    setDialogOpen(open);
  }

  function handleSelectMember(userId: string) {
    if (openDirectMessage.isPending) {
      return;
    }

    openDirectMessage.mutate(
      {
        id: workspaceId,
        data: { userId },
      },
      {
        onSuccess: (conversation) => {
          setDialogOpen(false);

          router.push(
            ROUTES.workspaceDirectMessage(workspaceId, conversation.id),
          );

          onNavigate?.();
        },
      },
    );
  }

  let directMessagesContent: ReactNode;

  if (isLoading) {
    directMessagesContent = (
      <div role="status" className="flex flex-col gap-1 px-2">
        <span className="sr-only">Загрузка переписок</span>
        <div
          aria-hidden
          className="h-8.5 rounded-lg bg-sidebar-accent motion-safe:animate-pulse"
        />
        <div
          aria-hidden
          className="h-8.5 rounded-lg bg-sidebar-accent motion-safe:animate-pulse"
        />
      </div>
    );
  } else if (directMessagesQuery.isError) {
    directMessagesContent = (
      <div className="flex flex-col items-start gap-1 px-2">
        <Typography
          as="p"
          role="alert"
          variant="body-small"
          className="text-sidebar-muted-foreground"
        >
          Не удалось загрузить переписки
        </Typography>
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-sidebar-primary"
          onClick={() => void directMessagesQuery.refetch()}
        >
          Повторить
        </Button>
      </div>
    );
  } else if (directMessages.length === 0) {
    directMessagesContent = (
      <Typography
        as="p"
        variant="body-small"
        className="px-2 py-1 text-sidebar-muted-foreground"
      >
        Пока нет переписок
      </Typography>
    );
  } else {
    directMessagesContent = directMessages.map((conversation) => {
      const href = ROUTES.workspaceDirectMessage(workspaceId, conversation.id);

      return (
        <NavigationItem
          key={conversation.id}
          render={<NextLink href={href} />}
          variant={pathname === href ? "selected" : "default"}
          className="pl-2"
        >
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-current"
          />
          <span className="min-w-0 flex-1 truncate">
            {conversation.otherUser.name}
          </span>
        </NavigationItem>
      );
    });
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 px-2 pt-4 pb-1">
        <Typography
          as="span"
          variant="label-sidebar-section"
          className="text-sidebar-muted-foreground uppercase"
        >
          Личные сообщения
        </Typography>

        <NewDirectMessageDialog
          workspaceId={workspaceId}
          open={dialogOpen}
          onOpenChange={handleDialogOpenChange}
          onSelect={handleSelectMember}
          isOpening={openDirectMessage.isPending}
          hasOpenError={openDirectMessage.isError}
        />
      </div>
      {directMessagesContent}
    </div>
  );
}

export { SidebarDirectMessages };
