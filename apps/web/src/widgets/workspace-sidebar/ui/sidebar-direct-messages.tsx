"use client";

import NextLink from "next/link";
import { usePathname } from "next/navigation";

import { useConversationsControllerFindDirectMessages } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { NavigationItem } from "@/shared/ui/navigation-item";
import { Typography } from "@/shared/ui/typography";

type SidebarDirectMessagesProps = {
  workspaceId: string;
};

/** Раздел личных переписок текущего рабочего пространства. */
function SidebarDirectMessages(props: SidebarDirectMessagesProps) {
  const { workspaceId } = props;
  const pathname = usePathname();

  const directMessagesQuery =
    useConversationsControllerFindDirectMessages(workspaceId);

  const directMessages = directMessagesQuery.data ?? [];

  return (
    <div className="flex flex-col">
      <div className="px-2 pt-4 pb-1">
        <Typography
          as="span"
          variant="label-sidebar-section"
          className="text-sidebar-muted-foreground uppercase"
        >
          Личные сообщения
        </Typography>
      </div>

      {directMessagesQuery.isPending ? (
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
      ) : directMessagesQuery.isError ? (
        <div className="flex flex-col items-start gap-1 px-2">
          <Typography
            as="p"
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
      ) : directMessages.length === 0 ? (
        <Typography
          as="p"
          variant="body-small"
          className="px-2 py-1 text-sidebar-muted-foreground"
        >
          Пока нет переписок
        </Typography>
      ) : (
        directMessages.map((conversation) => {
          const href = ROUTES.workspaceDirectMessage(
            workspaceId,
            conversation.id,
          );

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
        })
      )}
    </div>
  );
}

export { SidebarDirectMessages };
