"use client";

import type {
  FieldError as RHFError,
  UseFormRegisterReturn,
} from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

import {
  PROJECT_NAME_LABEL,
  PROJECT_NAME_PLACEHOLDER,
} from "../model/create-project-form";

type ProjectNameFieldProps = {
  error: RHFError | undefined;
  register: UseFormRegisterReturn;
};

function ProjectNameField({ error, register }: ProjectNameFieldProps) {
  const invalid = error !== undefined || undefined;

  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor="project-name" className="text-muted-foreground">
        {PROJECT_NAME_LABEL}
      </FieldLabel>
      <Input
        id="project-name"
        type="text"
        variant="app"
        placeholder={PROJECT_NAME_PLACEHOLDER}
        aria-invalid={invalid}
        autoComplete="off"
        {...register}
      />
      <FieldError errors={[error]} />
    </Field>
  );
}

export { ProjectNameField };
