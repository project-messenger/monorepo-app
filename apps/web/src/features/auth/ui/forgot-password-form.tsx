"use client";

import { ArrowLeft, ArrowRight, LoaderCircle } from "lucide-react";

import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { FieldGroup } from "@/shared/ui/field";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import { useForgotPassword } from "../model/use-forgot-password";
import { passwordResetCopy } from "../config/password-reset";
import { AuthHeader } from "./auth-header";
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

          {canRequest ? (
            <Button
              type="submit"
              size="auth"
              className="w-full justify-between"
              disabled={isPending}
            >
              {isPending
                ? passwordResetCopy.forgot.submitting
                : passwordResetCopy.forgot.submit}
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
          ) : (
            <Typography variant="body-small" className="text-muted-foreground">
              {passwordResetCopy.forgot.resendCountdown(timeLabel)}
            </Typography>
          )}
        </FieldGroup>
      </form>

      <Link
        href={ROUTES.LOGIN}
        className="mt-10 inline-flex w-fit items-center gap-2 text-primary hover:text-primary hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        <Typography as="span" variant="body-small">
          {passwordResetCopy.returnToLogin}
        </Typography>
      </Link>
    </div>
  );
}
