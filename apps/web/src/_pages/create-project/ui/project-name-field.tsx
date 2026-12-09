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

const NAME_ERROR_ID = "project-name-error";

function ProjectNameField(props: ProjectNameFieldProps) {
  const { error, register } = props;
  const isInvalid = error !== undefined;
  const errorId = isInvalid ? NAME_ERROR_ID : undefined;

  return (
    <Field data-invalid={isInvalid || undefined}>
      <FieldLabel htmlFor="project-name" className="text-muted-foreground">
        {PROJECT_NAME_LABEL}
      </FieldLabel>
      <Input
        id="project-name"
        type="text"
        variant="app"
        placeholder={PROJECT_NAME_PLACEHOLDER}
        aria-invalid={isInvalid || undefined}
        aria-describedby={errorId}
        autoComplete="off"
        {...register}
      />
      <FieldError id={errorId} errors={[error]} />
    </Field>
  );
}

export { ProjectNameField };
