"use client";

import { useEffect, useRef } from "react";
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

  // reset() без значений восстанавливает дефолты монтирования — сохранённые
  // email/пароль после handleBack ожили бы снова. Поэтому при реальной смене
  // pathname сбрасываем форму явными пустыми значениями, а первый прогон
  // (pathname совпадает с mount-значением) initialValues не трогает.
  const mountPathnameRef = useRef(pathname);
  useEffect(() => {
    if (pathname === mountPathnameRef.current) return;
    mountPathnameRef.current = pathname;
    reset(getDefaultValues(props.mode));
  }, [pathname, props.mode, reset]);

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
