"use client";

import type {
  FieldError as RHFError,
  UseFormRegisterReturn,
} from "react-hook-form";

import { Field, FieldError, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

import {
  PROJECT_KEY_LABEL,
  PROJECT_KEY_PLACEHOLDER,
} from "../model/create-project-form";

type ProjectKeyFieldProps = {
  error: RHFError | undefined;
  register: UseFormRegisterReturn;
};

const KEY_ERROR_ID = "project-key-error";

function ProjectKeyField(props: ProjectKeyFieldProps) {
  const { error, register } = props;
  const isInvalid = error !== undefined;
  const errorId = isInvalid ? KEY_ERROR_ID : undefined;

  return (
    <Field data-invalid={isInvalid || undefined}>
      <FieldLabel htmlFor="project-key" className="text-muted-foreground">
        {PROJECT_KEY_LABEL}
      </FieldLabel>
      <Input
        id="project-key"
        type="text"
        variant="app"
        placeholder={PROJECT_KEY_PLACEHOLDER}
        aria-invalid={isInvalid || undefined}
        aria-describedby={errorId}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        required
        {...register}
      />
      <FieldError id={errorId} errors={[error]} />
    </Field>
  );
}

export { ProjectKeyField };
