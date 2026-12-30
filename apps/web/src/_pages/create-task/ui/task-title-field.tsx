"use client";

import type { UseFormRegisterReturn } from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

import { TITLE_INPUT_ID, TITLE_LABEL } from "../config/create-task";

export type TaskTitleFieldProps = {
  error: { message?: string } | undefined;
  register: UseFormRegisterReturn;
  disabled: boolean;
};

const ERROR_ID = "task-title-error";

export function TaskTitleField(props: TaskTitleFieldProps) {
  const { error, register } = props;
  const isInvalid = error !== undefined;
  const errorId = isInvalid ? ERROR_ID : undefined;

  return (
    <Field data-invalid={isInvalid || undefined}>
      <FieldLabel htmlFor={TITLE_INPUT_ID} className="text-muted-foreground">
        {TITLE_LABEL}
      </FieldLabel>
      <Input
        id={TITLE_INPUT_ID}
        variant="app"
        type="text"
        autoComplete="off"
        aria-invalid={isInvalid || undefined}
        aria-describedby={errorId}
        disabled={props.disabled}
        {...register}
      />
      <FieldError id={errorId} errors={[error]} />
    </Field>
  );
}
