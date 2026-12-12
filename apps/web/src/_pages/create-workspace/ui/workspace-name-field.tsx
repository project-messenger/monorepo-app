import type {
  FieldError as RHFFieldError,
  UseFormRegisterReturn,
} from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

export function WorkspaceNameField({
  error,
  register,
}: {
  error?: RHFFieldError;
  register: UseFormRegisterReturn<"name">;
}) {
  const invalid = !!error || undefined;
  const errorId = error ? "workspace-name-error" : undefined;

  return (
    <Field className="mt-8" data-invalid={invalid}>
      <FieldLabel htmlFor="workspace-name" className="text-muted-foreground">
        Название пространства
      </FieldLabel>
      <Input
        autoComplete="organization"
        id="workspace-name"
        variant="default"
        className="h-12 rounded-md bg-surface px-3 text-body"
        aria-invalid={invalid}
        aria-describedby={errorId}
        {...register}
      />
      <FieldError id={errorId} errors={[error]} />
    </Field>
  );
}
