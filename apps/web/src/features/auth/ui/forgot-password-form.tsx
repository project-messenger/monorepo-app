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
        description={
          requestAccepted
            ? passwordResetCopy.forgot.acceptedDescription
            : passwordResetCopy.forgot.initialDescription
        }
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
            disabled={!canRequest}
            label={
              canRequest
                ? passwordResetCopy.forgot.submit
                : passwordResetCopy.forgot.resendCountdown(timeLabel)
            }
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
