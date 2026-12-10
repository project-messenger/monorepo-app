"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import {
  ApiError,
  useAuthControllerResendCode,
  useAuthControllerVerifyEmail,
  type User,
} from "@/shared/api";

import {
  EMAIL_VERIFICATION_RESEND_DELAY_SECONDS,
  EMAIL_VERIFICATION_TOAST_OPTIONS,
  emailVerificationCopy,
  formatResendCountdown,
} from "../config/email-verification";
import {
  emailVerificationCodeSchema,
  emailVerificationFormSchema,
  type EmailVerificationFormValues,
} from "./schemas";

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

function hasCompleteCodePrefix(value: string): boolean {
  for (let end = 1; end < value.length; end += 1) {
    if (emailVerificationCodeSchema.safeParse(value.slice(0, end)).success) {
      return true;
    }
  }

  return false;
}

function useEmailVerification(props: UseEmailVerificationProps) {
  const { email, password, onBack, onVerified } = props;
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
      !emailVerificationCodeSchema.safeParse(value).success ||
      verifyInFlight.current
    ) {
      return;
    }

    verifyInFlight.current = true;
    clearErrors("code");

    let verifiedUser: User;

    try {
      verifiedUser = await verifyEmail.mutateAsync({
        data: { email, password, code: value },
      });
    } catch (error) {
      const errorCode = errorCodeFrom(error);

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

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void handleSubmit((values) => submitCode(values.code))(event);
  }

  function handleCodeChange(value: string) {
    const nextCode = value.replace(/\D/g, "");

    if (hasCompleteCodePrefix(nextCode)) {
      setValue("code", "");
      setError("code", {
        type: "manual",
        message: emailVerificationCopy.codeLengthError,
      });
      return;
    }

    setValue("code", nextCode, { shouldDirty: true });
    clearErrors("code");
  }

  async function handleResend() {
    if (
      secondsUntilResend > 0 ||
      resendCode.isPending ||
      verifyInFlight.current
    ) {
      return;
    }

    clearErrors("code");

    try {
      await resendCode.mutateAsync({ data: { email } });
      setValue("code", "");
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
    handleSubmit: handleFormSubmit,
    handleCodeChange,
    handleResend,
  };
}

export { useEmailVerification };
