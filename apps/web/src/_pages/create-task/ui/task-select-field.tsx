"use client";

import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { SingleSelect } from "@/shared/ui/single-select";
import type { SingleSelectOption } from "@/shared/ui/single-select";

export type TaskSelectFieldProps = {
  id: string;
  label: string;
  options: readonly SingleSelectOption[];
  value: string;
  onValueChange: (value: string) => void;
  onBlur: () => void;
  error: { message?: string } | undefined;
  disabled?: boolean;
};

export function TaskSelectField(props: TaskSelectFieldProps) {
  const { id, label, options, value, onValueChange, onBlur, error, disabled } =
    props;
  const isInvalid = error !== undefined;
  const errorId = isInvalid ? `${id}-error` : undefined;

  return (
    <Field data-invalid={isInvalid || undefined}>
      <FieldLabel htmlFor={id} className="text-muted-foreground">
        {label}
      </FieldLabel>
      <SingleSelect
        id={id}
        variant="app"
        className="w-full"
        options={options}
        value={value}
        onValueChange={onValueChange}
        onBlur={onBlur}
        invalid={isInvalid}
        disabled={disabled}
      />
      <FieldError id={errorId} errors={[error]} />
    </Field>
  );
}
