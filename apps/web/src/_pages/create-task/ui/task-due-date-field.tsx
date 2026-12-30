"use client";

import type { UseFormRegisterReturn } from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

import {
  DUE_DATE_INPUT_ID,
  DUE_DATE_LABEL,
  DUE_DATE_MIN,
} from "../config/create-task";

export type TaskDueDateFieldProps = {
  error: { message?: string } | undefined;
  register: UseFormRegisterReturn;
  disabled: boolean;
};

const ERROR_ID = "task-due-date-error";

export function TaskDueDateField(props: TaskDueDateFieldProps) {
  const { error, register } = props;
  const isInvalid = error !== undefined;
  const errorId = isInvalid ? ERROR_ID : undefined;

  return (
    <Field data-invalid={isInvalid || undefined}>
      <FieldLabel htmlFor={DUE_DATE_INPUT_ID} className="text-muted-foreground">
        {DUE_DATE_LABEL}
      </FieldLabel>
      <Input
        id={DUE_DATE_INPUT_ID}
        variant="app"
        type="date"
        min={DUE_DATE_MIN}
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
