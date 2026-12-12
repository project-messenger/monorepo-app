"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { FieldError } from "react-hook-form";

import {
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
import { authErrorCodeOf } from "./auth-api-errors";
import { verifyEmailCodeSchema } from "./schemas";

type UseEmailVerificationProps = {
  email: string;
  password: string;
  onVerified: (user: User) => void;
  // Вызывается при 401 invalid_credentials, чтобы сценарий мог вернуться к форме.
  onInvalidCredentials?: () => void;
  attempt?: number;
};

function useEmailVerification(props: UseEmailVerificationProps) {
  const {
    email,
    password,
    onVerified,
    onInvalidCredentials,
    attempt = 0,
  } = props;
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
  // Текущая попытка для асинхронных запросов: синхронизируется после рендера.
  const attemptRef = useRef(attempt);
  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);

  // Новая попытка подтверждения: сбрасываем состояние прошлой попытки прямо
  // во время рендера, чтобы не показывать устаревшие данные и не отставать
  // от запросов, отправленных до смены попытки.
  const [lastAttempt, setLastAttempt] = useState(attempt);
  if (lastAttempt !== attempt) {
    setLastAttempt(attempt);
    setCode("");
    setFieldError(undefined);
    setStatusError(undefined);
    setResendNotice(undefined);
    setSecondsUntilResend(EMAIL_VERIFICATION_RESEND_DELAY_SECONDS);
  }

  useEffect(() => {
    if (secondsUntilResend === 0) return;

    const timerId = window.setTimeout(() => {
      setSecondsUntilResend((seconds) => Math.max(0, seconds - 1));
    }, 1000);

    return () => window.clearTimeout(timerId);
  }, [secondsUntilResend]);

  // EMAIL_VERIFICATION_CODE_LENGTH — только маска ввода (slice/maxLength),
  // валидность — сгенерированная схема.
  function isCodeValid(value: string) {
    return verifyEmailCodeSchema.safeParse(value).success;
  }

  async function submitCode(value: string) {
    if (!isCodeValid(value) || verifyInFlight.current) {
      return;
    }

    verifyInFlight.current = true;
    setFieldError(undefined);
    setStatusError(undefined);
    setResendNotice(undefined);

    const requestAttempt = attempt;
    let verifiedUser: User;

    try {
      verifiedUser = await verifyEmail.mutateAsync({
        data: { email, password, code: value },
      });
    } catch (error) {
      if (attemptRef.current !== requestAttempt) return;

      const errorCode = authErrorCodeOf(error);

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
        onInvalidCredentials?.();
      } else {
        setStatusError(emailVerificationCopy.verifyError);
      }

      return;
    } finally {
      // Сбрасываем всегда: попытка могла смениться, но флаг держит только
      // текущий запрос, и блокировка не должна остаться навсегда.
      verifyInFlight.current = false;
    }

    // Ответ пришёл уже для другой попытки — состояние и onVerified не трогаем.
    if (attemptRef.current !== requestAttempt) return;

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
    if (secondsUntilResend > 0 || resendCode.isPending || verifyEmail.isPending)
      return;

    setStatusError(undefined);
    setFieldError(undefined);
    setResendNotice(undefined);

    const requestAttempt = attempt;

    try {
      await resendCode.mutateAsync({ data: { email } });
      if (attemptRef.current !== requestAttempt) return;
      setCode("");
      setSecondsUntilResend(EMAIL_VERIFICATION_RESEND_DELAY_SECONDS);
      setResendNotice(emailVerificationCopy.resendSent);
    } catch {
      if (attemptRef.current !== requestAttempt) return;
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
      !isCodeValid(code) || verifyEmail.isPending || resendCode.isPending,
    isResendDisabled:
      secondsUntilResend > 0 || resendCode.isPending || verifyEmail.isPending,
    isResending: resendCode.isPending,
    isVerifying: verifyEmail.isPending,
    handleSubmit,
    handleCodeChange,
    handleCodePaste,
    handleResend,
  };
}

export { useEmailVerification };
