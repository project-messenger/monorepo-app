"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { FieldError } from "react-hook-form";

import {
  ApiError,
  useAuthControllerResendCode,
  useAuthControllerVerifyEmail,
  type User,
} from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { Field, FieldGroup } from "@/shared/ui/field";
import { Typography } from "@/shared/ui/typography";

import {
  EMAIL_VERIFICATION_CODE_LENGTH,
  EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  emailVerificationCopy,
  formatResendCountdown,
} from "../config/email-verification";
import { AuthHeader } from "./auth-header";
import { TextField } from "./text-field";

type EmailVerificationProps = {
  email: string;
  password: string;
  onBack: () => void;
  onVerified: (user: User) => void;
};

function errorCodeFrom(error: unknown): string | undefined {
  if (
    !(error instanceof ApiError) ||
    typeof error.body !== "object" ||
    !error.body
  ) {
    return undefined;
  }

  if ("errorCode" in error.body && typeof error.body.errorCode === "string") {
    return error.body.errorCode;
  }

  return undefined;
}

function EmailVerification(props: EmailVerificationProps) {
  const { email, password, onBack, onVerified } = props;
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<FieldError>();
  const [statusError, setStatusError] = useState<string>();
  const [resendNotice, setResendNotice] = useState<string>();
  const [secondsUntilResend, setSecondsUntilResend] = useState(
    EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  );
  const verifyEmail = useAuthControllerVerifyEmail();
  const resendCode = useAuthControllerResendCode();
  const verifyInFlight = useRef(false);

  useEffect(() => {
    if (secondsUntilResend === 0) return;

    const timerId = window.setTimeout(() => {
      setSecondsUntilResend((seconds) => Math.max(0, seconds - 1));
    }, 1000);

    return () => window.clearTimeout(timerId);
  }, [secondsUntilResend]);

  async function submitCode(value: string) {
    if (
      value.length !== EMAIL_VERIFICATION_CODE_LENGTH ||
      verifyInFlight.current
    ) {
      return;
    }

    verifyInFlight.current = true;
    setFieldError(undefined);
    setStatusError(undefined);
    setResendNotice(undefined);

    try {
      const user = await verifyEmail.mutateAsync({
        data: { email, password, code: value },
      });
      onVerified(user);
    } catch (error) {
      const errorCode = errorCodeFrom(error);

      if (errorCode === "invalid_code") {
        setFieldError({
          type: "server",
          message: emailVerificationCopy.invalidCode,
        });
      } else if (errorCode === "code_expired") {
        setCode("");
        setFieldError({
          type: "server",
          message: emailVerificationCopy.expiredCode,
        });
      } else if (errorCode === "invalid_credentials") {
        setCode("");
        setStatusError(emailVerificationCopy.invalidCredentials);
      } else {
        setStatusError(emailVerificationCopy.verifyError);
      }
    } finally {
      verifyInFlight.current = false;
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitCode(code);
  }

  function handleCodeChange(value: string) {
    const nextCode = value
      .replace(/\D/g, "")
      .slice(0, EMAIL_VERIFICATION_CODE_LENGTH);
    setCode(nextCode);
    setFieldError(undefined);
    setStatusError(undefined);
    setResendNotice(undefined);

    if (nextCode.length === EMAIL_VERIFICATION_CODE_LENGTH) {
      void submitCode(nextCode);
    }
  }

  async function handleResend() {
    if (secondsUntilResend > 0 || resendCode.isPending) return;

    setStatusError(undefined);
    setFieldError(undefined);
    setResendNotice(undefined);

    try {
      await resendCode.mutateAsync({ data: { email } });
      setCode("");
      setSecondsUntilResend(EMAIL_VERIFICATION_RESEND_DELAY_SECONDS);
      setResendNotice(emailVerificationCopy.resendSent);
    } catch {
      setStatusError(emailVerificationCopy.resendError);
    }
  }

  const resendLabel =
    secondsUntilResend > 0
      ? emailVerificationCopy.resendCountdown(
          formatResendCountdown(secondsUntilResend),
        )
      : emailVerificationCopy.resend;

  return (
    <div className="flex flex-col gap-8">
      <Button
        type="button"
        variant="link"
        className="self-start px-0"
        onClick={onBack}
      >
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        {emailVerificationCopy.back}
      </Button>

      <div>
        <Typography
          variant="caption"
          className="mb-3 tracking-wider text-primary uppercase"
        >
          {emailVerificationCopy.eyebrow}
        </Typography>
        <AuthHeader
          title={emailVerificationCopy.title}
          description={emailVerificationCopy.description(email)}
        />
        <Typography
          variant="body-small"
          className="-mt-5 mb-6 text-muted-foreground"
        >
          {emailVerificationCopy.privacyNote}
        </Typography>

        <form noValidate onSubmit={handleSubmit}>
          <FieldGroup>
            <TextField
              id="verification-code"
              label={emailVerificationCopy.codeLabel}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              placeholder={emailVerificationCopy.codePlaceholder}
              maxLength={EMAIL_VERIFICATION_CODE_LENGTH}
              value={code}
              error={fieldError}
              disabled={verifyEmail.isPending || resendCode.isPending}
              className="text-center tracking-widest"
              onChange={(event) => handleCodeChange(event.currentTarget.value)}
            />

            <Typography variant="body-small" className="text-muted-foreground">
              {emailVerificationCopy.codeHint}
            </Typography>

            {statusError && (
              <Typography
                role="alert"
                variant="body-small"
                className="text-destructive"
              >
                {statusError}
              </Typography>
            )}

            {resendNotice && (
              <Typography
                role="status"
                variant="body-small"
                className="text-primary"
              >
                {resendNotice}
              </Typography>
            )}

            <Field>
              <Button
                type="submit"
                size="auth"
                className="justify-start"
                disabled={
                  code.length !== EMAIL_VERIFICATION_CODE_LENGTH ||
                  verifyEmail.isPending ||
                  resendCode.isPending
                }
              >
                {emailVerificationCopy.submit}
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            </Field>

            <Button
              type="button"
              variant="link"
              className="self-start px-0"
              disabled={secondsUntilResend > 0 || resendCode.isPending}
              onClick={() => void handleResend()}
            >
              {resendCode.isPending ? "Отправляем…" : resendLabel}
            </Button>

            <Typography variant="body-small" className="text-muted-foreground">
              {emailVerificationCopy.deliveryHint}
            </Typography>
          </FieldGroup>
        </form>
      </div>
    </div>
  );
}

export { EmailVerification };
