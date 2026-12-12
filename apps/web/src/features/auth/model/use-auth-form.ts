"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { usePathname } from "next/navigation";

import { getDefaultValues } from "../lib/get-default-values";
import { createAuthResolver } from "./schemas";
import type { AuthFormData, AuthFormProps, AuthFormValues } from "./types";

export function useAuthForm(props: AuthFormProps) {
  const isRegister = props.mode === "register";
  const pathname = usePathname();

  const { register, handleSubmit, getFieldState, formState, reset } = useForm<
    AuthFormValues,
    unknown,
    AuthFormData
  >({
    resolver: createAuthResolver(props.mode),
    defaultValues: getDefaultValues(props.mode, props.initialValues),
  });

  // Экземпляр формы не перемонтируется при soft-navigation (уход на главную и
  // обратно), поэтому при смене pathname сбрасываем состояние прошлой
  // валидации: ошибки и touched чистятся, введённые значения сохраняются.
  useEffect(() => {
    reset(undefined, { keepValues: true });
  }, [pathname, reset]);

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
