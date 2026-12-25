import { EllipsisIcon } from "lucide-react";

import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";

type MessageActionsProps = {
  onOpenThread: () => void;
  className?: string;
};

/** Меню действий с сообщением. */
function MessageActions(props: MessageActionsProps) {
  const { onOpenThread, className } = props;

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className={className}
                />
              }
            />
          }
          aria-label="Действия"
        >
          <EllipsisIcon aria-hidden />
        </TooltipTrigger>

        <TooltipContent>Действия</TooltipContent>
      </Tooltip>

      <DropdownMenuContent align="end" className="w-auto">
        <DropdownMenuItem onClick={onOpenThread}>
          Открыть ветку
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { MessageActions };
