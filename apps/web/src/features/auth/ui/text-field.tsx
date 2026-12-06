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
  const errorId = `${id}-error`;

  return (
    <Field data-invalid={invalid}>
      <FieldLabel
        htmlFor={id}
        className="text-muted-foreground group-data-[invalid=true]/field:text-destructive"
      >
        {label}
      </FieldLabel>
      <Input
        id={id}
        variant="auth"
        {...props}
        aria-invalid={invalid}
        aria-describedby={error ? errorId : undefined}
      />
      <FieldError id={errorId} errors={[error]} />
    </Field>
  );
}

export { TextField };
