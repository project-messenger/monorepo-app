"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { FieldError } from "react-hook-form";
import { toast } from "sonner";

import {
  ApiError,
  useAuthControllerResendCode,
  useAuthControllerVerifyEmail,
  type User,
} from "@/shared/api";

import {
  EMAIL_VERIFICATION_CODE_LENGTH,
  EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  EMAIL_VERIFICATION_TOAST_OPTIONS,
  emailVerificationCopy,
  formatResendCountdown,
} from "../config/email-verification";

type UseEmailVerificationProps = {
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

function useEmailVerification(props: UseEmailVerificationProps) {
  const { email, password, onBack, onVerified } = props;
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<FieldError>();
  const [now, setNow] = useState(() => Date.now());
  const [resendAvailableAt, setResendAvailableAt] = useState(
    () => Date.now() + EMAIL_VERIFICATION_RESEND_DELAY_SECONDS * 1000,
  );
  const verifyEmail = useAuthControllerVerifyEmail();
  const resendCode = useAuthControllerResendCode();
  const verifyInFlight = useRef(false);

  useEffect(() => {
    const timerId = window.setInterval(() => {
      const currentTime = Date.now();
      setNow(currentTime);

      if (currentTime >= resendAvailableAt) {
        window.clearInterval(timerId);
      }
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [resendAvailableAt]);

  const secondsUntilResend = Math.max(
    0,
    Math.ceil((resendAvailableAt - now) / 1000),
  );

  async function submitCode(value: string) {
    if (
      value.length !== EMAIL_VERIFICATION_CODE_LENGTH ||
      verifyInFlight.current
    ) {
      return;
    }

    verifyInFlight.current = true;
    setFieldError(undefined);

    let verifiedUser: User;

    try {
      verifiedUser = await verifyEmail.mutateAsync({
        data: { email, password, code: value },
      });
    } catch (error) {
      const errorCode = errorCodeFrom(error);

      if (errorCode === "invalid_code") {
        setCode("");
        toast.error(
          emailVerificationCopy.invalidCode,
          EMAIL_VERIFICATION_TOAST_OPTIONS,
        );
      } else if (errorCode === "code_expired") {
        setCode("");
        toast.error(
          emailVerificationCopy.expiredCode,
          EMAIL_VERIFICATION_TOAST_OPTIONS,
        );
      } else if (errorCode === "invalid_credentials") {
        setCode("");
        toast.error(
          emailVerificationCopy.invalidCredentials,
          EMAIL_VERIFICATION_TOAST_OPTIONS,
        );
        onBack();
      } else {
        toast.error(
          emailVerificationCopy.verifyError,
          EMAIL_VERIFICATION_TOAST_OPTIONS,
        );
      }

      return;
    } finally {
      verifyInFlight.current = false;
    }

    toast.success(
      emailVerificationCopy.verified,
      EMAIL_VERIFICATION_TOAST_OPTIONS,
    );
    onVerified(verifiedUser);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitCode(code);
  }

  function handleCodeChange(value: string) {
    const nextCode = value.replace(/\D/g, "");

    if (nextCode.length > EMAIL_VERIFICATION_CODE_LENGTH) {
      setCode("");
      setFieldError({
        type: "manual",
        message: emailVerificationCopy.codeLengthError,
      });
      return;
    }

    setCode(nextCode);
    setFieldError(undefined);
  }

  async function handleResend() {
    if (secondsUntilResend > 0 || resendCode.isPending) return;

    setFieldError(undefined);

    try {
      await resendCode.mutateAsync({ data: { email } });
      setCode("");
      const currentTime = Date.now();
      setNow(currentTime);
      setResendAvailableAt(
        currentTime + EMAIL_VERIFICATION_RESEND_DELAY_SECONDS * 1000,
      );
      toast.success(
        emailVerificationCopy.resendSent,
        EMAIL_VERIFICATION_TOAST_OPTIONS,
      );
    } catch {
      toast.error(
        emailVerificationCopy.resendError,
        EMAIL_VERIFICATION_TOAST_OPTIONS,
      );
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
    handleResend,
  };
}

export { useEmailVerification };
