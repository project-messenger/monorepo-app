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
      <FieldLabel htmlFor="workspace-name">Название пространства</FieldLabel>
      <Input
        autoComplete="organization"
        id="workspace-name"
        variant="default"
        className="h-10 rounded-md bg-background px-3 text-body"
        {...register}
      />
    </Field>
  );
}
