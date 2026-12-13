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
  // email/пароль после handleBack ожили бы снова. При смене pathname сбрасываем
  // форму явными пустыми значениями. Страница может быть скрыта Activity
  // (cacheComponents) и показана снова на том же pathname: cleanup помечает
  // скрытие, а следующий setup сбрасывает форму явно пустыми значениями.
  // Важно отличать реальное скрытие Activity от двойного вызова эффектов в
  // StrictMode (dev): mount setup → cleanup → setup без паузы. Флаг скрытия
  // включаем только после первого закоммиченного setup (через microtask:
  // cleanup StrictMode выполняется синхронно до microtask), иначе второй setup
  // стёр бы сохранённые initialValues. Первый прогон (pathname совпадает с
  // mount-значением) initialValues не трогает.
  const mountPathnameRef = useRef(pathname);
  const wasHiddenRef = useRef(false);
  const armedRef = useRef(false);
  useEffect(() => {
    if (wasHiddenRef.current) {
      wasHiddenRef.current = false;
      mountPathnameRef.current = pathname;
      reset(getDefaultValues(props.mode));
    } else if (pathname !== mountPathnameRef.current) {
      mountPathnameRef.current = pathname;
      reset(getDefaultValues(props.mode));
    }
    queueMicrotask(() => {
      armedRef.current = true;
    });
    return () => {
      if (armedRef.current) {
        wasHiddenRef.current = true;
      }
    };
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
