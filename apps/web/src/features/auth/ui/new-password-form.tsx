"use client";

import { ArrowRight, LoaderCircle } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { FieldGroup } from "@/shared/ui/field";

import { passwordResetCopy } from "../config/password-reset";
import { useNewPasswordForm } from "../model/use-new-password-form";
import { PasswordField } from "./password-field";

export function NewPasswordForm({ token }: { token: string }) {
  const { passwordField, passwordError, isPending, onFormSubmit } =
    useNewPasswordForm(token);

  return (
    <form noValidate onSubmit={onFormSubmit}>
      <FieldGroup>
        <PasswordField
          id="reset-password"
          label={passwordResetCopy.reset.passwordLabel}
          autoComplete="new-password"
          placeholder={passwordResetCopy.reset.passwordPlaceholder}
          disabled={isPending}
          error={passwordError}
          {...passwordField}
        />

        <Button
          type="submit"
          size="auth"
          className="w-full justify-between"
          disabled={isPending}
        >
          {isPending
            ? passwordResetCopy.reset.submitting
            : passwordResetCopy.reset.submit}
          {isPending ? (
            <LoaderCircle
              data-icon="inline-end"
              className="animate-spin"
              aria-hidden="true"
            />
          ) : (
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          )}
        </Button>
      </FieldGroup>
    </form>
  );
}
