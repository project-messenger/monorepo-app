"use client";

import type { UseFormRegisterReturn } from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Textarea } from "@/shared/ui/textarea";

import { DESCRIPTION_INPUT_ID, DESCRIPTION_LABEL } from "../config/create-task";

export type TaskDescriptionFieldProps = {
  error: { message?: string } | undefined;
  register: UseFormRegisterReturn;
  disabled: boolean;
};

const ERROR_ID = "task-description-error";

export function TaskDescriptionField(props: TaskDescriptionFieldProps) {
  const { error, register } = props;
  const isInvalid = error !== undefined;
  const errorId = isInvalid ? ERROR_ID : undefined;

  return (
    <Field data-invalid={isInvalid || undefined}>
      <FieldLabel
        htmlFor={DESCRIPTION_INPUT_ID}
        className="text-muted-foreground"
      >
        {DESCRIPTION_LABEL}
      </FieldLabel>
      <Textarea
        id={DESCRIPTION_INPUT_ID}
        variant="app"
        className="min-h-24"
        aria-invalid={isInvalid || undefined}
        aria-describedby={errorId}
        disabled={props.disabled}
        {...register}
      />
      <FieldError id={errorId} errors={[error]} />
    </Field>
  );
}
