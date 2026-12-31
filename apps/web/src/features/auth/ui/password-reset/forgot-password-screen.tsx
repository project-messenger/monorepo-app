"use client";

import { Typography } from "@/shared/ui/typography";

import { passwordResetCopy } from "../../config/password-reset";
import { useForgotPassword } from "../../model/password-reset/use-forgot-password";
import { AuthHeader } from "../forms/auth-header";
import { ForgotPasswordForm } from "./forgot-password-form";
import { ReturnToLoginLink } from "./return-to-login-link";

type ForgotPasswordScreenProps = {
  resendDelaySeconds?: number;
};

export function ForgotPasswordScreen({
  resendDelaySeconds,
}: ForgotPasswordScreenProps) {
  const state = useForgotPassword(resendDelaySeconds);
  const description = state.requestAccepted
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
      <ForgotPasswordForm state={state} />
      <ReturnToLoginLink />
    </div>
  );
}
