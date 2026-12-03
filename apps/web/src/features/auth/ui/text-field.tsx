import type { ComponentProps } from "react";
import type { FieldError as FormFieldError } from "react-hook-form";
import { Field, FieldLabel, FieldError } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

type TextFieldProps = ComponentProps<typeof Input> & {
  id: string;
  label: string;
  error?: FormFieldError;
};

function TextField({ id, label, error, ...props }: TextFieldProps) {
  const invalid = !!error || undefined;

  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} {...props} aria-invalid={invalid} />
      <FieldError errors={[error]} />
    </Field>
  );
}

export { TextField };
