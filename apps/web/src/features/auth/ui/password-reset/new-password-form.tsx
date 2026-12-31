"use client";

import { ArrowRight } from "lucide-react";

import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { FieldGroup } from "@/shared/ui/field";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import { passwordResetCopy } from "../../config/password-reset";
import { useNewPasswordForm } from "../../model/password-reset/use-new-password-form";
import { AuthSubmitButton } from "../forms/auth-submit-button";
import { PasswordField } from "../forms/password-field";
import { ReturnToLoginLink } from "./return-to-login-link";

export function NewPasswordForm({ token }: { token: string }) {
  const {
    passwordField,
    passwordError,
    isPending,
    completionState,
    onFormSubmit,
  } = useNewPasswordForm(token);

  if (completionState !== null) {
    let completionMessage: string;
    if (completionState === "active-session") {
      completionMessage = passwordResetCopy.reset.activeSessionSuccess;
    } else if (completionState === "session-check-failed") {
      completionMessage = passwordResetCopy.reset.sessionCheckFailedSuccess;
    } else {
      completionMessage = passwordResetCopy.reset.requestUnknown;
    }

    return (
      <>
        <Typography
          role="status"
          variant="body-small"
          className="text-muted-foreground"
        >
          {completionMessage}
        </Typography>
        <Button
          className="mt-4 w-full justify-between"
          size="auth"
          nativeButton={false}
          render={<Link href={ROUTES.OVERVIEW} />}
        >
          {passwordResetCopy.reset.returnToApp}
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Button>
        {completionState !== "active-session" && <ReturnToLoginLink />}
      </>
    );
  }

  return (
    <>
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
      <ReturnToLoginLink />
    </>
  );
}
