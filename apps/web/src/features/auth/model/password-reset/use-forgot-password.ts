"use client";

import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { useAuthControllerForgotPassword } from "@/shared/api";

import { AUTH_TOAST_OPTIONS } from "../../config/auth";
import { formatCountdown } from "../../config/countdown";
import {
  PASSWORD_RESET_RESEND_DELAY_SECONDS,
  passwordResetCopy,
} from "../../config/password-reset";
import {
  authErrorCodeOf,
  authServerFieldErrors,
  rateLimitedErrorMessage,
} from "../errors/auth-api-errors";
import {
  type ForgotPasswordData,
  type ForgotPasswordFormValues,
  forgotPasswordResolver,
} from "../forms/schemas";

export function useForgotPassword(
  resendDelaySeconds = PASSWORD_RESET_RESEND_DELAY_SECONDS,
) {
  const [resendDeadlines, setResendDeadlines] = useState<Map<string, number>>(
    () => new Map(),
  );
  const [now, setNow] = useState(0);
  const forgotPassword = useAuthControllerForgotPassword();
  const submitInFlight = useRef(false);
  const isActive = useRef(false);
  const requestGeneration = useRef(0);
  const {
    register,
    handleSubmit: validateForm,
    setError,
    clearErrors,
    control,
    formState: { errors },
  } = useForm<ForgotPasswordFormValues, unknown, ForgotPasswordData>({
    resolver: forgotPasswordResolver,
    defaultValues: { email: "" },
  });

  useEffect(() => {
    isActive.current = true;

    return () => {
      isActive.current = false;
      requestGeneration.current += 1;
      submitInFlight.current = false;
    };
  }, []);

  const email = useWatch({ control, name: "email", defaultValue: "" });
  const currentEmail = normalizeEmail(email);
  const resendAvailableAt = resendDeadlines.get(currentEmail) ?? null;
  const requestAccepted = resendAvailableAt !== null;
  const futureDeadlines = Array.from(resendDeadlines.values()).filter(
    (deadline) => deadline > now,
  );
  const nextResendAvailableAt =
    futureDeadlines.length > 0 ? Math.min(...futureDeadlines) : null;

  useEffect(() => {
    if (nextResendAvailableAt === null) return;

    const timeoutId = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(1000, nextResendAvailableAt - Date.now()),
    );
    const updateWhenVisible = () => {
      if (document.visibilityState === "visible") setNow(Date.now());
    };
    document.addEventListener("visibilitychange", updateWhenVisible);

    return () => {
      window.clearTimeout(timeoutId);
      document.removeEventListener("visibilitychange", updateWhenVisible);
    };
  }, [now, nextResendAvailableAt]);

  const remainingCooldownMs =
    resendAvailableAt === null ? 0 : resendAvailableAt - now;
  const secondsRemaining = Math.max(0, Math.ceil(remainingCooldownMs / 1000));
  const canRequest = !requestAccepted || secondsRemaining === 0;
  const timeLabel = formatCountdown(secondsRemaining);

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
    const requestId = ++requestGeneration.current;
    setNow(Date.now());

    const submitValidatedForm = validateForm(async (data) => {
      if (!isActive.current || requestId !== requestGeneration.current) return;
      clearErrors("email");

      try {
        await forgotPassword.mutateAsync({ data });
        // 204 подтверждает принятие запроса сервером. Записываем cooldown и
        // при временно скрытой Activity: состояние экрана сохранится и будет
        // показано при возвращении. При настоящем unmount React проигнорирует
        // обновление состояния.
        const requestAcceptedAt = Date.now();
        const resendDeadline = requestAcceptedAt + resendDelaySeconds * 1000;
        setNow(requestAcceptedAt);
        setResendDeadlines((deadlines) =>
          new Map(deadlines).set(normalizeEmail(data.email), resendDeadline),
        );
      } catch (caught) {
        if (!isActive.current || requestId !== requestGeneration.current)
          return;

        if (authErrorCodeOf(caught) === "validation_failed") {
          const fieldErrors = authServerFieldErrors(caught);
          if (fieldErrors?.email) {
            setError("email", { type: "server", message: fieldErrors.email });
            return;
          }
        }

        const requestError =
          authErrorCodeOf(caught) === "rate_limited"
            ? rateLimitedErrorMessage
            : passwordResetCopy.forgot.requestError;
        toast.error(requestError, AUTH_TOAST_OPTIONS);
      }
    });

    void submitValidatedForm(event).finally(() => {
      if (isActive.current && requestId === requestGeneration.current) {
        submitInFlight.current = false;
      }
    });
  };

  const emailField = register("email", {
    onChange: () => {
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

export type ForgotPasswordFormState = ReturnType<typeof useForgotPassword>;

function normalizeEmail(email: string): string {
  return email.trim().normalize("NFC").toLowerCase();
}
