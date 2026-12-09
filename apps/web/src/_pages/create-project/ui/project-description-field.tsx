"use client";

import type {
  FieldError as RHFError,
  UseFormRegisterReturn,
} from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Textarea } from "@/shared/ui/textarea";

import {
  PROJECT_DESCRIPTION_LABEL,
  PROJECT_DESCRIPTION_PLACEHOLDER,
} from "../model/create-project-form";

type ProjectDescriptionFieldProps = {
  error: RHFError | undefined;
  register: UseFormRegisterReturn;
};

// Описание необязательное: длину проверяет контракт, ошибку показываем той же FieldError.
function ProjectDescriptionField({
  error,
  register,
}: ProjectDescriptionFieldProps) {
  const invalid = error !== undefined || undefined;

  return (
    <Field data-invalid={invalid}>
      <FieldLabel
        htmlFor="project-description"
        className="text-muted-foreground"
      >
        {PROJECT_DESCRIPTION_LABEL}
      </FieldLabel>
      <Textarea
        id="project-description"
        variant="app"
        rows={5}
        placeholder={PROJECT_DESCRIPTION_PLACEHOLDER}
        aria-invalid={invalid}
        {...register}
      />
      <FieldError errors={[error]} />
    </Field>
  );
}

export { ProjectDescriptionField };
