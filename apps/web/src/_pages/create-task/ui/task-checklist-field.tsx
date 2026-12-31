"use client";

import type { ChangeEvent, KeyboardEvent } from "react";

import { Button } from "@/shared/ui/button";
import { FieldError } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Typography } from "@/shared/ui/typography";

import {
  CHECKLIST_ADD_LABEL,
  CHECKLIST_DRAFT_ARIA_LABEL,
  CHECKLIST_DRAFT_PLACEHOLDER,
  CHECKLIST_EMPTY_TEXT,
  CHECKLIST_LABEL,
} from "../config/create-task";
import type { TaskChecklistItemView } from "../model/use-task-checklist";
import { TaskChecklistItemRow } from "./task-checklist-item-row";

const CHECKLIST_DRAFT_ID = "task-checklist-draft";
const CHECKLIST_DRAFT_ERROR_ID = "task-checklist-draft-error";

export type TaskChecklistFieldProps = {
  items: readonly TaskChecklistItemView[];
  isEmpty: boolean;
  draft: string;
  draftInvalid: boolean;
  draftError: { message?: string } | undefined;
  serverError: { message?: string } | undefined;
  isDraftDisabled: boolean;
  onDraftChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onDraftKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onAdd: () => void;
};

export function TaskChecklistField(props: TaskChecklistFieldProps) {
  const {
    draft,
    draftError,
    draftInvalid,
    isDraftDisabled,
    isEmpty,
    items,
    onAdd,
    onDraftChange,
    onDraftKeyDown,
    serverError,
  } = props;
  const draftErrorId = draftInvalid ? CHECKLIST_DRAFT_ERROR_ID : undefined;
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-1.5">
        <Typography
          as="p"
          variant="label-field"
          className="text-muted-foreground"
        >
          {CHECKLIST_LABEL}
        </Typography>
        <div className="min-h-26 rounded-md border border-input bg-input-background p-3.5">
          {isEmpty && (
            <Typography as="p" variant="body" className="text-muted-foreground">
              {CHECKLIST_EMPTY_TEXT}
            </Typography>
          )}
          {!isEmpty && (
            <ul className="flex flex-col gap-2">
              {items.map((item) => (
                <TaskChecklistItemRow
                  key={item.id}
                  item={item}
                  disabled={isDraftDisabled}
                />
              ))}
            </ul>
          )}
        </div>
        <FieldError errors={[serverError]} />
      </div>
      <div className="mt-3 flex flex-col gap-1.5">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id={CHECKLIST_DRAFT_ID}
            value={draft}
            onChange={onDraftChange}
            onKeyDown={onDraftKeyDown}
            placeholder={CHECKLIST_DRAFT_PLACEHOLDER}
            aria-label={CHECKLIST_DRAFT_ARIA_LABEL}
            aria-invalid={draftInvalid || undefined}
            aria-describedby={draftErrorId}
            disabled={isDraftDisabled}
            variant="app"
            className="flex-1"
            autoComplete="off"
          />
          <Button
            type="button"
            variant="outline"
            size="app"
            disabled={isDraftDisabled}
            onClick={onAdd}
            className="shrink-0"
          >
            {CHECKLIST_ADD_LABEL}
          </Button>
        </div>
        <FieldError id={CHECKLIST_DRAFT_ERROR_ID} errors={[draftError]} />
      </div>
    </div>
  );
}
