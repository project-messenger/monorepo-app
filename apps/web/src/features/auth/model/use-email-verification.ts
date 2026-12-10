"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { FieldError } from "react-hook-form";

import {
  ApiError,
  useAuthControllerResendCode,
  useAuthControllerVerifyEmail,
  type User,
} from "@/shared/api";

import {
  EMAIL_VERIFICATION_CODE_LENGTH,
  EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  emailVerificationCopy,
  formatResendCountdown,
} from "../config/email-verification";

type UseEmailVerificationProps = {
  email: string;
  password: string;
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

function useEmailVerification(props: UseEmailVerificationProps) {
  const { email, password, onVerified } = props;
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

    let verifiedUser: User;

    try {
      verifiedUser = await verifyEmail.mutateAsync({
        data: { email, password, code: value },
      });
    } catch (error) {
      const errorCode = errorCodeFrom(error);

      if (errorCode === "invalid_code") {
        setCode("");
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

      return;
    } finally {
      verifyInFlight.current = false;
    }

    onVerified(verifiedUser);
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

  function handleCodePaste(value: string) {
    const pastedCode = value.replace(/\D/g, "");

    if (pastedCode.length > EMAIL_VERIFICATION_CODE_LENGTH) {
      setCode("");
      setFieldError({
        type: "server",
        message: emailVerificationCopy.codeLengthError,
      });
      setStatusError(undefined);
      setResendNotice(undefined);
      return;
    }

    handleCodeChange(pastedCode);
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

  return {
    code,
    fieldError,
    statusError,
    resendNotice,
    resendLabel,
    isInputDisabled: verifyEmail.isPending || resendCode.isPending,
    isSubmitDisabled:
      code.length !== EMAIL_VERIFICATION_CODE_LENGTH ||
      verifyEmail.isPending ||
      resendCode.isPending,
    isResendDisabled: secondsUntilResend > 0 || resendCode.isPending,
    isResending: resendCode.isPending,
    handleSubmit,
    handleCodeChange,
    handleCodePaste,
    handleResend,
  };
}

export { useEmailVerification };
