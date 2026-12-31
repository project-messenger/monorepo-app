"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import {
  useAuthControllerResendCode,
  useAuthControllerVerifyEmail,
  type User,
} from "@/shared/api";

import {
  EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  EMAIL_VERIFICATION_TOAST_OPTIONS,
  emailVerificationCopy,
  formatResendCountdown,
} from "../../config/email-verification";
import {
  authErrorCodeOf,
  rateLimitedErrorMessage,
} from "../errors/auth-api-errors";
import {
  emailVerificationCodeSchema,
  emailVerificationFormSchema,
  type EmailVerificationFormValues,
} from "../forms/schemas";

type UseEmailVerificationProps = {
  email: string;
  password: string;
  onVerified: (user: User) => void;
  onInvalidCredentials?: () => void;
  attempt?: number;
  resendDelaySeconds?: number;
};

function hasCompleteCodePrefix(value: string): boolean {
  for (let end = 1; end < value.length; end += 1) {
    if (emailVerificationCodeSchema.safeParse(value.slice(0, end)).success) {
      return true;
    }
  }

  return false;
}

function useEmailVerification(props: UseEmailVerificationProps) {
  const {
    email,
    password,
    onVerified,
    onInvalidCredentials,
    attempt = 0,
    resendDelaySeconds = EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  } = props;

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    clearErrors,
    control,
    formState: { errors },
  } = useForm<EmailVerificationFormValues>({
    resolver: zodResolver(emailVerificationFormSchema),
    defaultValues: { code: "" },
  });

  const code = useWatch({ control, name: "code", defaultValue: "" });
  const [resendTimer, setResendTimer] = useState({
    attempt,
    delay: resendDelaySeconds,
    seconds: resendDelaySeconds,
  });
  const secondsUntilResend =
    resendTimer.attempt === attempt && resendTimer.delay === resendDelaySeconds
      ? resendTimer.seconds
      : resendDelaySeconds;

  const verifyEmail = useAuthControllerVerifyEmail();
  const resendCode = useAuthControllerResendCode();
  const verifyInFlight = useRef(false);
  const attemptRef = useRef(attempt);

  useEffect(() => {
    attemptRef.current = attempt;
    setValue("code", "");
    clearErrors("code");
  }, [attempt, clearErrors, setValue]);

  useEffect(() => {
    if (secondsUntilResend === 0) return;

    const timerId = window.setTimeout(() => {
      setResendTimer({
        attempt,
        delay: resendDelaySeconds,
        seconds: Math.max(0, secondsUntilResend - 1),
      });
    }, 1000);

    return () => window.clearTimeout(timerId);
  }, [attempt, resendDelaySeconds, secondsUntilResend]);

  async function submitCode(value: string) {
    if (
      !emailVerificationCodeSchema.safeParse(value).success ||
      verifyInFlight.current
    ) {
      return;
    }

    verifyInFlight.current = true;
    clearErrors("code");

    const requestAttempt = attemptRef.current;
    let verifiedUser: User;

    try {
      verifiedUser = await verifyEmail.mutateAsync({
        data: { email, password, code: value },
      });
    } catch (error) {
      if (attemptRef.current !== requestAttempt) return;

      const errorCode = authErrorCodeOf(error);

      if (errorCode === "invalid_code") {
        setValue("code", "");
        toast.error(
          emailVerificationCopy.invalidCode,
          EMAIL_VERIFICATION_TOAST_OPTIONS,
        );
      } else if (errorCode === "code_expired") {
        setValue("code", "");
        toast.error(
          emailVerificationCopy.expiredCode,
          EMAIL_VERIFICATION_TOAST_OPTIONS,
        );
      } else if (errorCode === "invalid_credentials") {
        setValue("code", "");
        toast.error(
          emailVerificationCopy.invalidCredentials,
          EMAIL_VERIFICATION_TOAST_OPTIONS,
        );
        onInvalidCredentials?.();
      } else if (errorCode === "rate_limited") {
        toast.error(rateLimitedErrorMessage, EMAIL_VERIFICATION_TOAST_OPTIONS);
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

    if (attemptRef.current !== requestAttempt) return;

    toast.success(
      emailVerificationCopy.verified,
      EMAIL_VERIFICATION_TOAST_OPTIONS,
    );
    onVerified(verifiedUser);
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void handleSubmit((values) => submitCode(values.code))(event);
  }

  function handleCodeChange(value: string) {
    const nextCode = value.replace(/\D/g, "");

    if (hasCompleteCodePrefix(nextCode)) {
      setValue("code", code);
      return;
    }

    setValue("code", nextCode, { shouldDirty: true });
    clearErrors("code");
  }

  function handleCodePaste(value: string) {
    const nextCode = value.replace(/\D/g, "");

    if (hasCompleteCodePrefix(nextCode)) {
      setValue("code", "");
      setError("code", {
        type: "manual",
        message: emailVerificationCopy.codeLengthError,
      });
      return;
    }

    handleCodeChange(nextCode);
  }

  async function handleResend() {
    if (
      secondsUntilResend > 0 ||
      resendCode.isPending ||
      verifyEmail.isPending ||
      verifyInFlight.current
    ) {
      return;
    }

    clearErrors("code");
    const requestAttempt = attemptRef.current;

    try {
      await resendCode.mutateAsync({ data: { email } });

      if (attemptRef.current !== requestAttempt) return;

      setValue("code", "");
      setResendTimer({
        attempt: requestAttempt,
        delay: resendDelaySeconds,
        seconds: resendDelaySeconds,
      });
      toast.success(
        emailVerificationCopy.resendSent,
        EMAIL_VERIFICATION_TOAST_OPTIONS,
      );
    } catch (error) {
      if (attemptRef.current !== requestAttempt) return;

      toast.error(
        authErrorCodeOf(error) === "rate_limited"
          ? rateLimitedErrorMessage
          : emailVerificationCopy.resendError,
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
    fieldError: errors.code,
    codeField: register("code"),
    resendLabel,
    isInputDisabled: verifyEmail.isPending || resendCode.isPending,
    isSubmitDisabled:
      !emailVerificationCodeSchema.safeParse(code).success ||
      verifyEmail.isPending ||
      resendCode.isPending,
    isResendDisabled:
      secondsUntilResend > 0 || resendCode.isPending || verifyEmail.isPending,
    isResending: resendCode.isPending,
    isVerifying: verifyEmail.isPending,
    handleSubmit: handleFormSubmit,
    handleCodeChange,
    handleCodePaste,
    handleResend,
  };
}

export { useEmailVerification };
