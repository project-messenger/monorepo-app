"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";

import { useAuthControllerResetPassword } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import { AUTH_TOAST_OPTIONS } from "../config/auth";
import { passwordResetCopy } from "../config/password-reset";
import { clearSession } from "./handle-expired-session";
import { newPasswordResolver } from "./schemas";
import type { NewPasswordData, NewPasswordFormValues } from "./schemas";
import { authErrorCodeOf, authServerFieldErrors } from "./auth-api-errors";
import { useResetOnPageRestore } from "./use-reset-on-page-restore";
import { toast } from "sonner";

export function useNewPasswordForm(token: string) {
  const {
    register,
    handleSubmit: validateForm,
    setError,
    clearErrors,
    reset,
    formState: { errors },
  } = useForm<NewPasswordFormValues, unknown, NewPasswordData>({
    resolver: newPasswordResolver,
    defaultValues: { password: "" },
  });
  const resetPassword = useAuthControllerResetPassword();
  const queryClient = useQueryClient();
  const submitInFlight = useRef(false);
  const requestGeneration = useRef(0);
  const currentToken = useRef(token);
  const router = useRouter();

  useEffect(() => {
    if (currentToken.current !== token) {
      currentToken.current = token;
      reset({ password: "" });
    }

    return () => {
      requestGeneration.current += 1;
      submitInFlight.current = false;
    };
  }, [reset, token]);

  const onFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    if (submitInFlight.current) {
      event.preventDefault();
      return;
    }

    submitInFlight.current = true;
    const requestId = ++requestGeneration.current;
    const submitValidatedForm = validateForm(async (data) => {
      clearErrors("password");

      try {
        await resetPassword.mutateAsync({
          data: { ...data, token },
        });
        if (requestId !== requestGeneration.current) return;

        await clearSession(queryClient);
        if (requestId !== requestGeneration.current) return;

        toast.success(
          passwordResetCopy.reset.requestSuccess,
          AUTH_TOAST_OPTIONS,
        );
        router.replace(ROUTES.LOGIN);
      } catch (caught) {
        if (requestId !== requestGeneration.current) return;

        if (authErrorCodeOf(caught) === "validation_failed") {
          const passwordError = authServerFieldErrors(caught)?.password;
          if (passwordError) {
            setError("password", { type: "server", message: passwordError });
            return;
          }
        } else if (authErrorCodeOf(caught) === "invalid_reset_token") {
          router.replace(ROUTES.RESET_PASSWORD);
          return;
        }

        toast.error(passwordResetCopy.reset.requestError, AUTH_TOAST_OPTIONS);
      }
    });

    void submitValidatedForm(event).finally(() => {
      if (requestId === requestGeneration.current) {
        submitInFlight.current = false;
      }
    });
  };

  const passwordField = register("password", {
    onChange: () => {
      clearErrors("password");
    },
  });

  const resetForm = useCallback(() => {
    requestGeneration.current += 1;
    submitInFlight.current = false;
    reset({ password: "" });
  }, [reset]);
  useResetOnPageRestore(resetForm);

  return {
    passwordField,
    passwordError: errors.password,
    isPending: resetPassword.isPending,
    onFormSubmit,
  };
}
