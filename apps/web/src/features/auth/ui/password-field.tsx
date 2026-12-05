import type { ComponentProps, ReactNode } from "react";
import type { FieldError as FormFieldError } from "react-hook-form";
import { Field, FieldLabel, FieldError } from "@/shared/ui/field";
import { PasswordInput } from "@/shared/ui/password-input";
import { Typography } from "@/shared/ui/typography";

type PasswordFieldProps = ComponentProps<typeof PasswordInput> & {
  id: string;
  label: string;
  error?: FormFieldError;
  labelAction?: ReactNode;
  description?: ReactNode;
};

function PasswordField({
  id,
  label,
  error,
  labelAction,
  description,
  ...props
}: PasswordFieldProps) {
  const invalid = !!error || undefined;
  const errorId = `${id}-error`;

  return (
    <Field data-invalid={invalid}>
      <div className="flex items-center justify-between">
        <FieldLabel
          htmlFor={id}
          className="text-muted-foreground group-data-[invalid=true]/field:text-destructive"
        >
          {label}
        </FieldLabel>
        {labelAction}
      </div>
      <PasswordInput
        id={id}
        variant="auth"
        {...props}
        aria-invalid={invalid}
        aria-describedby={error ? errorId : undefined}
      />
      <FieldError id={errorId} errors={[error]} />
      {!error && description && (
        <Typography variant="caption" className="text-muted-foreground">
          {description}
        </Typography>
      )}
    </Field>
  );
}

export { PasswordField };
