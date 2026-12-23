"use client";

import { FieldGroup } from "@/shared/ui/field";
import { Typography } from "@/shared/ui/typography";

import { useForgotPassword } from "../model/use-forgot-password";
import { passwordResetCopy } from "../config/password-reset";
import { AuthSubmitButton } from "./auth-submit-button";
import { AuthHeader } from "./auth-header";
import { ReturnToLoginLink } from "./return-to-login-link";
import { TextField } from "./text-field";

type ForgotPasswordFormProps = {
  resendDelaySeconds?: number;
};

export function ForgotPasswordForm({
  resendDelaySeconds,
}: ForgotPasswordFormProps) {
  const {
    requestAccepted,
    canRequest,
    isPending,
    timeLabel,
    onFormSubmit,
    emailField,
    emailError,
    statusError,
  } = useForgotPassword(resendDelaySeconds);

  const submitDisabled = !canRequest;
  const resendLabel = submitDisabled
    ? passwordResetCopy.forgot.resendCountdown(timeLabel)
    : passwordResetCopy.forgot.resend;
  const submitLabel = requestAccepted
    ? resendLabel
    : passwordResetCopy.forgot.submit;
  const description = requestAccepted
    ? passwordResetCopy.forgot.acceptedDescription
    : passwordResetCopy.forgot.initialDescription;

  return (
    <div className="mt-10 flex flex-col">
      <Typography
        variant="caption"
        className="mb-2 tracking-wide text-primary uppercase"
      >
        {passwordResetCopy.eyebrow}
      </Typography>

      <AuthHeader
        title={passwordResetCopy.forgot.title}
        description={description}
      />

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
          {statusError && (
            <Typography
              role="alert"
              variant="body-small"
              className="text-destructive"
            >
              {statusError}
            </Typography>
          )}
        </FieldGroup>
      </form>

      <ReturnToLoginLink />
    </div>
  );
}
