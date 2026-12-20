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
  const descriptionText =
    !error && description ? (
      <Typography variant="caption" className="text-muted-foreground">
        {description}
      </Typography>
    ) : null;
  const fieldMessage = error ? (
    <FieldError id={errorId} errors={[error]} />
  ) : (
    descriptionText
  );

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
      {/* Зарезервированная строка под полем (максимум строк ошибки/описания,
          line-height body-small): появление ошибки не сдвигает верстку. */}
      <div className="min-h-[1.178rem]">{fieldMessage}</div>
    </Field>
  );
}

export { PasswordField };
