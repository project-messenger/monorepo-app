"use client";
import { useRef } from "react";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ROUTES } from "@/shared/config";
import { sessionQueryKey } from "@/shared/api";

import { AUTH_TOAST_OPTIONS } from "../config/auth";
import { passwordResetCopy } from "../config/password-reset";
import { newPasswordResolver } from "./schemas";
import type { NewPasswordData, NewPasswordFormValues } from "./schemas";
import { toast } from "sonner";
import { useAuthControllerResetPassword } from "@/shared/api";
import { authErrorCodeOf, authServerFieldErrors } from "./auth-api-errors";

export function useNewPasswordForm(token: string) {
  const {
    register,
    handleSubmit: validateForm,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<NewPasswordFormValues, unknown, NewPasswordData>({
    resolver: newPasswordResolver,
    defaultValues: { password: "" },
  });
  const resetPassword = useAuthControllerResetPassword();
  const queryClient = useQueryClient();
  const submitInFlight = useRef(false);
  const router = useRouter();

  const submitValidatedForm = validateForm(async (data) => {
    clearErrors("password");

    try {
      await resetPassword.mutateAsync({
        data: { ...data, token },
      });
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== sessionQueryKey[0],
      });
      queryClient.setQueryData(sessionQueryKey, null);
      toast.success(passwordResetCopy.reset.requestSuccess, AUTH_TOAST_OPTIONS);
      router.replace(ROUTES.LOGIN);
    } catch (caught) {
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

  const passwordField = register("password", {
    onChange: () => {
      clearErrors("password");
    },
  });

  return {
    passwordField,
    passwordError: errors.password,
    isPending: resetPassword.isPending,
    onFormSubmit,
  };
}
