"use client";

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { useAuthControllerForgotPassword } from "@/shared/api";

import { authErrorCodeOf, authServerFieldErrors } from "./auth-api-errors";
import { forgotPasswordResolver } from "./schemas";
import type { ForgotPasswordData, ForgotPasswordFormValues } from "./schemas";

const RESEND_DELAY_SECONDS = 60;
const SEND_ERROR_MESSAGE = "Не удалось отправить письмо. Попробуйте ещё раз";
const TOAST_OPTIONS = { duration: 5000, closeButton: true } as const;

export function useForgotPassword(resendDelaySeconds = RESEND_DELAY_SECONDS) {
  const [requestAccepted, setRequestAccepted] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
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
    if (!requestAccepted || secondsRemaining === 0) return;

    const timeoutId = window.setTimeout(() => {
      setSecondsRemaining((seconds) => Math.max(0, seconds - 1));
    }, 1000);

    return () => window.clearTimeout(timeoutId);
  }, [requestAccepted, secondsRemaining]);

  const submitValidatedForm = validateForm(async (data) => {
    clearErrors("email");

    try {
      await forgotPassword.mutateAsync({ data });
      setRequestAccepted(true);
      setSecondsRemaining(resendDelaySeconds);
    } catch (caught) {
      if (authErrorCodeOf(caught) === "validation_failed") {
        const fieldErrors = authServerFieldErrors(caught);
        if (fieldErrors?.email) {
          setError("email", { type: "server", message: fieldErrors.email });
          return;
        }
      }

      toast.error(SEND_ERROR_MESSAGE, TOAST_OPTIONS);
    }
  });

  const onFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    if (submitInFlight.current) {
      event.preventDefault();
      return;
    }

    submitInFlight.current = true;
    void submitValidatedForm(event).finally(() => {
      submitInFlight.current = false;
    });
  };

  const emailField = register("email", {
    onChange: () => {
      setRequestAccepted(false);
      setSecondsRemaining(0);
      clearErrors("email");
    },
  });

  const canRequest = !requestAccepted || secondsRemaining === 0;
  const timeLabel = `${String(Math.floor(secondsRemaining / 60)).padStart(2, "0")}:${String(secondsRemaining % 60).padStart(2, "0")}`;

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
