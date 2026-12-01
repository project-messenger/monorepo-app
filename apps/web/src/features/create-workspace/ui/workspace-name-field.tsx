import type { UseFormRegisterReturn } from "react-hook-form";

import { Field, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

export function WorkspaceNameField({
  register,
}: {
  register: UseFormRegisterReturn<"name">;
}) {
  return (
    <Field className="mt-8">
      <FieldLabel htmlFor="workspace-name" className="text-muted-foreground">
        Название пространства
      </FieldLabel>
      <Input
        autoComplete="organization"
        id="workspace-name"
        variant="default"
        className="h-12 rounded-md bg-surface px-3 text-body"
        {...register}
      />
    </Field>
  );
}
