"use client";

import { FieldGroup } from "@/shared/ui/field";

import { passwordResetCopy } from "../config/password-reset";
import { useNewPasswordForm } from "../model/use-new-password-form";
import { AuthSubmitButton } from "./auth-submit-button";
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

        <AuthSubmitButton
          isPending={isPending}
          label={passwordResetCopy.reset.submit}
          pendingLabel={passwordResetCopy.reset.submitting}
        />
      </FieldGroup>
    </form>
  );
}
