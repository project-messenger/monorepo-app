"use client";
import { useRef } from "react";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import { ROUTES } from "@/shared/config";

import { newPasswordResolver } from "./schemas";
import type { NewPasswordData, NewPasswordFormValues } from "./schemas";
import { toast } from "sonner";
import { useAuthControllerResetPassword } from "@/shared/api";
import { authErrorCodeOf, authServerFieldErrors } from "./auth-api-errors";

const TOAST_OPTIONS = { duration: 5000, closeButton: true } as const;
const SEND_ERROR_MESSAGE = "Не удалось изменить пароль. Попробуйте ещё раз";
const SEND_SUCCESS_MESSAGE = "Пароль изменён. Войдите с новым паролем.";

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
  const submitInFlight = useRef(false);
  const router = useRouter();

  const submitValidatedForm = validateForm(async (data) => {
    clearErrors("password");

    try {
      await resetPassword.mutateAsync({
        data: { ...data, token },
      });
      toast.success(SEND_SUCCESS_MESSAGE, TOAST_OPTIONS);
      router.replace(ROUTES.LOGIN);
    } catch (caught) {
      if (authErrorCodeOf(caught) === "validation_failed") {
        const passwordError = authServerFieldErrors(caught)?.password;
        if (passwordError) {
          setError("password", { type: "server", message: passwordError });
          return;
        }
      } else if (authErrorCodeOf(caught) === "invalid_reset_token") {
        router.replace("/reset-password");
        return;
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
