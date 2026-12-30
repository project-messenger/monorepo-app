"use client";

import { useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useFieldArray, useWatch } from "react-hook-form";
import type { Control, UseFormSetValue } from "react-hook-form";

import { CHECKLIST_REMOVE_LABEL } from "../config/create-task";
import { checklistDraftSchema } from "./create-task-schema";
import type { CreateTaskFormValues } from "./create-task-schema";
import { createTaskFieldErrorMessage } from "./error-messages";

const CHECKLIST_DRAFT_FALLBACK_MESSAGE = "Введите текст пункта чеклиста";

export type TaskChecklistItemView = {
  id: string;
  text: string;
  isDone: boolean;
  checkboxLabel: string;
  removeLabel: string;
  onToggle: (checked: boolean) => void;
  onRemove: () => void;
};

export function useTaskChecklist(params: {
  control: Control<CreateTaskFormValues>;
  setValue: UseFormSetValue<CreateTaskFormValues>;
  disabled: boolean;
  onChecklistChange?: () => void;
}) {
  const { fields, append, remove } = useFieldArray({
    control: params.control,
    name: "checklist",
  });
  const watchedItems = useWatch({
    control: params.control,
    name: "checklist",
  });
  const [draft, setDraft] = useState("");
  const [draftErrorMessage, setDraftErrorMessage] = useState<string | null>(
    null,
  );

  function addDraft() {
    params.onChecklistChange?.();
    const parsed = checklistDraftSchema.safeParse(draft, {
      error: (issue) =>
        createTaskFieldErrorMessage({
          ...issue,
          path: ["checklist", 0, "text"],
        }),
    });
    if (!parsed.success) {
      setDraftErrorMessage(
        parsed.error.issues[0]?.message ?? CHECKLIST_DRAFT_FALLBACK_MESSAGE,
      );
      return false;
    }
    append({ text: parsed.data, isDone: false });
    setDraft("");
    setDraftErrorMessage(null);
    return true;
  }

  function handleDraftChange(event: ChangeEvent<HTMLInputElement>) {
    params.onChecklistChange?.();
    setDraft(event.target.value);
    if (draftErrorMessage !== null) {
      setDraftErrorMessage(null);
    }
  }

  function handleDraftKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!params.disabled) {
        addDraft();
      }
    }
  }

  function handleAddClick() {
    if (!params.disabled) {
      addDraft();
    }
  }

  const items: TaskChecklistItemView[] = fields.map((field, index) => {
    function handleToggle(checked: boolean) {
      params.onChecklistChange?.();
      params.setValue(`checklist.${index}.isDone`, checked);
    }

    function handleRemove() {
      params.onChecklistChange?.();
      remove(index);
    }

    return {
      id: field.id,
      text: watchedItems?.[index]?.text ?? field.text,
      isDone: watchedItems?.[index]?.isDone ?? field.isDone ?? false,
      checkboxLabel: field.text,
      removeLabel: `${CHECKLIST_REMOVE_LABEL} ${index + 1}`,
      onToggle: handleToggle,
      onRemove: handleRemove,
    };
  });

  return {
    items,
    isEmpty: items.length === 0,
    draft,
    draftInvalid: draftErrorMessage !== null,
    draftError:
      draftErrorMessage !== null ? { message: draftErrorMessage } : undefined,
    onDraftChange: handleDraftChange,
    onDraftKeyDown: handleDraftKeyDown,
    onAdd: handleAddClick,
    commitDraft: () => draft === "" || addDraft(),
    isDraftDisabled: params.disabled,
  };
}
