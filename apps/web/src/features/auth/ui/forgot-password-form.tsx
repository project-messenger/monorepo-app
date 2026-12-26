"use client";

import { FieldGroup } from "@/shared/ui/field";

import { passwordResetCopy } from "../config/password-reset";
import type { ForgotPasswordFormState } from "../model/use-forgot-password";
import { AuthSubmitButton } from "./auth-submit-button";
import { TextField } from "./text-field";

type ForgotPasswordFormProps = {
  state: ForgotPasswordFormState;
};

export function ForgotPasswordForm({ state }: ForgotPasswordFormProps) {
  const {
    requestAccepted,
    canRequest,
    isPending,
    timeLabel,
    onFormSubmit,
    emailField,
    emailError,
  } = state;

  const submitDisabled = !canRequest;
  const resendLabel = submitDisabled
    ? passwordResetCopy.forgot.resendCountdown(timeLabel)
    : passwordResetCopy.forgot.resend;
  const submitLabel = requestAccepted
    ? resendLabel
    : passwordResetCopy.forgot.submit;
  return (
    <form noValidate onSubmit={onFormSubmit}>
      <FieldGroup>
        <TextField
          id="forgot-password-email"
          label={passwordResetCopy.forgot.emailLabel}
          type="email"
          autoComplete="email"
          placeholder={passwordResetCopy.forgot.emailPlaceholder}
          disabled={isPending}
          error={emailError}
          {...emailField}
        />

        <AuthSubmitButton
          isPending={isPending}
          disabled={submitDisabled}
          label={submitLabel}
          pendingLabel={passwordResetCopy.forgot.submitting}
        />
      </FieldGroup>
    </form>
  );
}
