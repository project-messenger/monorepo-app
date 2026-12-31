"use client";

import { useCallback } from "react";
import { useForm } from "react-hook-form";

import { getDefaultValues } from "../../lib/get-default-values";
import { createAuthResolver } from "./schemas";
import { useResetOnPageRestore } from "./use-reset-on-page-restore";
import type { AuthFormData, AuthFormProps, AuthFormValues } from "./types";

export function useAuthForm(props: AuthFormProps) {
  const isRegister = props.mode === "register";

  const { register, handleSubmit, getFieldState, formState, reset } = useForm<
    AuthFormValues,
    unknown,
    AuthFormData
  >({
    resolver: createAuthResolver(props.mode),
    defaultValues: getDefaultValues(props.mode, props.initialValues),
  });

  // reset() без значений восстанавливает дефолты монтирования — сохранённые
  // email/пароль после handleBack ожили бы снова. При смене pathname и
  // восстановлении из Activity сбрасываем форму явными пустыми значениями
  // (когда сбрасывать — решает useResetOnPageRestore).
  const resetForm = useCallback(() => {
    reset(getDefaultValues(props.mode));
  }, [props.mode, reset]);
  useResetOnPageRestore(resetForm);

  function submit(data: AuthFormData) {
    if (props.mode === "login") {
      props.onSubmit(data);
    } else if ("name" in data) {
      props.onSubmit(data);
    }
  }

  return {
    isRegister,
    register,
    handleSubmit,
    getFieldState,
    formState,
    submit,
  };
}
