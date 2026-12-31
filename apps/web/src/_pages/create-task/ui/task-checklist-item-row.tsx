"use client";

import { Trash2Icon } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Typography } from "@/shared/ui/typography";

import type { TaskChecklistItemView } from "../model/use-task-checklist";

export type TaskChecklistItemRowProps = {
  item: TaskChecklistItemView;
  disabled: boolean;
};

export function TaskChecklistItemRow(props: TaskChecklistItemRowProps) {
  const { disabled, item } = props;

  function handleToggle(checked: boolean) {
    item.onToggle(checked);
  }

  function handleRemove() {
    item.onRemove();
  }

  return (
    <li className="flex items-center gap-2">
      <Checkbox
        checked={item.isDone}
        onCheckedChange={handleToggle}
        disabled={disabled}
        aria-label={item.checkboxLabel}
      />
      <Typography
        as="span"
        variant="body"
        className="min-w-0 flex-1 wrap-break-word text-foreground"
      >
        {item.text}
      </Typography>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={item.removeLabel}
        disabled={disabled}
        onClick={handleRemove}
      >
        <Trash2Icon aria-hidden className="size-4" />
      </Button>
    </li>
  );
}
