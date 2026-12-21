"use client";

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { useAuthControllerForgotPassword } from "@/shared/api";

import { AUTH_TOAST_OPTIONS } from "../config/auth";
import {
  formatPasswordResetCountdown,
  PASSWORD_RESET_RESEND_DELAY_SECONDS,
  passwordResetCopy,
} from "../config/password-reset";
import { authErrorCodeOf, authServerFieldErrors } from "./auth-api-errors";
import { forgotPasswordResolver } from "./schemas";
import type { ForgotPasswordData, ForgotPasswordFormValues } from "./schemas";

export function useForgotPassword(
  resendDelaySeconds = PASSWORD_RESET_RESEND_DELAY_SECONDS,
) {
  const [requestAccepted, setRequestAccepted] = useState(false);
  const [resendAvailableAt, setResendAvailableAt] = useState<number | null>(
    null,
  );
  const [now, setNow] = useState(0);
  const forgotPassword = useAuthControllerForgotPassword();
  const submitInFlight = useRef(false);
  const {
    register,
    handleSubmit: validateForm,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<ForgotPasswordFormValues, unknown, ForgotPasswordData>({
    resolver: forgotPasswordResolver,
    defaultValues: { email: "" },
  });

  useEffect(() => {
    if (resendAvailableAt === null || resendAvailableAt <= now) return;

    const timeoutId = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(1000, resendAvailableAt - Date.now()),
    );
    const updateWhenVisible = () => {
      if (document.visibilityState === "visible") setNow(Date.now());
    };
    document.addEventListener("visibilitychange", updateWhenVisible);

    return () => {
      window.clearTimeout(timeoutId);
      document.removeEventListener("visibilitychange", updateWhenVisible);
    };
  }, [now, resendAvailableAt]);

  const secondsRemaining =
    resendAvailableAt === null
      ? 0
      : Math.max(0, Math.ceil((resendAvailableAt - now) / 1000));
  const canRequest = !requestAccepted || secondsRemaining === 0;
  const timeLabel = formatPasswordResetCountdown(secondsRemaining);

  const onFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    if (!canRequest) {
      event.preventDefault();
      return;
    }

    if (submitInFlight.current) {
      event.preventDefault();
      return;
    }

    submitInFlight.current = true;
    setNow(Date.now());

    const submitValidatedForm = validateForm(async (data) => {
      clearErrors("email");

      try {
        await forgotPassword.mutateAsync({ data });
        const requestAcceptedAt = Date.now();
        setNow(requestAcceptedAt);
        setRequestAccepted(true);
        setResendAvailableAt(requestAcceptedAt + resendDelaySeconds * 1000);
      } catch (caught) {
        if (authErrorCodeOf(caught) === "validation_failed") {
          const fieldErrors = authServerFieldErrors(caught);
          if (fieldErrors?.email) {
            setError("email", { type: "server", message: fieldErrors.email });
            return;
          }
        }

        toast.error(passwordResetCopy.forgot.requestError, AUTH_TOAST_OPTIONS);
      }
    });

    void submitValidatedForm(event).finally(() => {
      submitInFlight.current = false;
    });
  };

  const emailField = register("email", {
    onChange: () => {
      setRequestAccepted(false);
      setResendAvailableAt(null);
      clearErrors("email");
    },
  });

  return {
    requestAccepted,
    canRequest,
    isPending: forgotPassword.isPending,
    timeLabel,
    emailField,
    emailError: errors.email,
    onFormSubmit,
  };
}
