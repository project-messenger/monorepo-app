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

const DESCRIPTION_ERROR_ID = "project-description-error";

// Описание необязательное: длину проверяет контракт, ошибку показываем той же FieldError.
function ProjectDescriptionField({
  error,
  register,
}: ProjectDescriptionFieldProps) {
  const isInvalid = error !== undefined;
  const errorId = isInvalid ? DESCRIPTION_ERROR_ID : undefined;

  return (
    <Field data-invalid={isInvalid || undefined}>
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
        aria-invalid={isInvalid || undefined}
        aria-describedby={errorId}
        {...register}
      />
      <FieldError id={errorId} errors={[error]} />
    </Field>
  );
}

export { ProjectDescriptionField };
