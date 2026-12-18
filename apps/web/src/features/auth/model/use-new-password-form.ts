"use client";

import { useForm } from "react-hook-form";

import { newPasswordResolver } from "./schemas";
import type { NewPasswordData, NewPasswordFormValues } from "./schemas";

export function useNewPasswordForm() {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<NewPasswordFormValues, unknown, NewPasswordData>({
    resolver: newPasswordResolver,
    defaultValues: { password: "" },
  });

  return {
    passwordField: register("password"),
    passwordError: errors.password,
    handleSubmit: handleSubmit(() => undefined),
  };
}
