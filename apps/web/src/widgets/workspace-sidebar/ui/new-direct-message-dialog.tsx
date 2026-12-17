"use client";

import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { Avatar, AvatarFallback } from "@/shared/ui/avatar";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog";
import { Search } from "@/shared/ui/search";
import { Typography } from "@/shared/ui/typography";
import { getInitials } from "@/shared/lib/get-initials";
import { useDirectMessageMembers } from "../model/use-direct-message-members";

type NewDirectMessageDialogProps = {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (userId: string) => void;
  isOpening: boolean;
  hasOpenError: boolean;
};

/** Диалог выбора собеседника для личной переписки. */
function NewDirectMessageDialog(props: NewDirectMessageDialogProps) {
  const { workspaceId, open, onOpenChange, onSelect, isOpening, hasOpenError } =
    props;

  const [search, setSearch] = useState("");

  const { filteredMembers, hasMembers, isLoading, isError, refetch } =
    useDirectMessageMembers(workspaceId, open, search);

  function handleOpenChange(next: boolean) {
    if (next) {
      setSearch("");
    }

    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Новое личное сообщение"
            className="text-sidebar-primary hover:bg-sidebar-accent hover:text-sidebar-primary"
          />
        }
      >
        <PlusIcon aria-hidden className="size-4" />
      </DialogTrigger>

      <DialogContent
        forceRenderBackdrop
        closeButtonDisabled={isOpening}
        className="gap-6 sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>Новое личное сообщение</DialogTitle>
          <DialogDescription>Выберите собеседника</DialogDescription>
        </DialogHeader>

        <Search
          placeholder="Поиск по имени"
          aria-label="Поиск собеседника"
          shortcut={null}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />

        <div className="flex max-h-[min(22rem,40dvh)] scrollbar-thin scrollbar-thumb-muted-foreground scrollbar-track-transparent flex-col gap-1 overflow-y-auto">
          {isLoading ? (
            <Typography
              role="status"
              variant="body-small"
              className="text-muted-foreground"
            >
              Загрузка участников...
            </Typography>
          ) : isError ? (
            <div className="flex flex-col items-start gap-2">
              <Typography
                role="alert"
                variant="body-small"
                className="text-destructive"
              >
                Не удалось загрузить участников
              </Typography>

              <Button type="button" variant="link" size="sm" onClick={refetch}>
                Повторить
              </Button>
            </div>
          ) : !hasMembers ? (
            <Typography variant="body-small" className="text-muted-foreground">
              Нет доступных собеседников
            </Typography>
          ) : filteredMembers.length === 0 ? (
            <Typography variant="body-small" className="text-muted-foreground">
              Никого не найдено
            </Typography>
          ) : (
            filteredMembers.map((member) => (
              <Button
                key={member.userId}
                type="button"
                variant="ghost"
                disabled={isOpening}
                className="h-auto min-h-12 w-full justify-start gap-3 px-2 py-2 text-left"
                onClick={() => onSelect(member.userId)}
              >
                <Avatar aria-hidden>
                  <AvatarFallback>{getInitials(member.name)}</AvatarFallback>
                </Avatar>

                <Typography as="span" className="min-w-0 truncate">
                  {member.name}
                </Typography>
              </Button>
            ))
          )}
        </div>

        {isOpening && (
          <Typography
            role="status"
            variant="body-small"
            className="text-muted-foreground"
          >
            Открываем переписку...
          </Typography>
        )}

        {hasOpenError && (
          <Typography
            role="alert"
            variant="body-small"
            className="text-destructive"
          >
            Не удалось открыть переписку. Попробуйте ещё раз.
          </Typography>
        )}

        <DialogFooter>
          <DialogClose
            disabled={isOpening}
            render={<Button variant="link" size="default" />}
          >
            Отмена
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { NewDirectMessageDialog };
