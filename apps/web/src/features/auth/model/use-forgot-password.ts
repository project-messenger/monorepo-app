"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";

import { forgotPasswordResolver } from "./schemas";
import type { ForgotPasswordData, ForgotPasswordFormValues } from "./schemas";

const RESEND_DELAY_SECONDS = 60;

export function useForgotPassword(resendDelaySeconds = RESEND_DELAY_SECONDS) {
  const [requestAccepted, setRequestAccepted] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const {
    register,
    handleSubmit: handleFormSubmit,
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

  const handleSubmit = handleFormSubmit(() => {
    setRequestAccepted(true);
    setSecondsRemaining(resendDelaySeconds);
  });

  const emailField = register("email", {
    onChange: () => {
      setRequestAccepted(false);
      setSecondsRemaining(0);
    },
  });

  const canRequest = !requestAccepted || secondsRemaining === 0;
  const timeLabel = `${String(Math.floor(secondsRemaining / 60)).padStart(2, "0")}:${String(secondsRemaining % 60).padStart(2, "0")}`;

  return {
    requestAccepted,
    canRequest,
    timeLabel,
    emailField,
    emailError: errors.email,
    handleSubmit,
  };
}
