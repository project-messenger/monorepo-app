"use client";

import { useState } from "react";

import type { User } from "@/shared/api";

import { useAuthSuccess } from "./use-auth-success";
import type { AuthFormInitialValues } from "./types";

type AuthFlowState = {
  step: "form" | "verification";
  email: string;
  password: string;
};

const initialFlowState: AuthFlowState = {
  step: "form",
  email: "",
  password: "",
};

/**
 * Сценарий входа и регистрации на одной странице: формы и экран подтверждения
 * почты сменяют друг друга без смены URL (отдельной страницы /verify-email
 * нет). Email и пароль после 202 регистрации / 403 email_not_verified живут
 * только в памяти страницы (RAM) — для автозаполнения формы подтверждения
 * и возврата к форме; никуда, кроме React Query-кэша, они не сохраняются.
 */
export function useAuthFlow() {
  const { finish } = useAuthSuccess();
  const [flow, setFlow] = useState<AuthFlowState>(initialFlowState);

  // Регистрация принята (202): письмо отправлено, показываем ввод кода.
  function handleAccepted(email: string, password: string) {
    setFlow({ step: "verification", email, password });
  }

  // Вход выполнен (200): сессия уже получена, ведём пользователя дальше.
  function handleAuthenticated(user: User) {
    void finish(user);
  }

  // 403 email_not_verified: тот же экран ввода кода, что и после регистрации.
  function handleEmailNotVerified(email: string, password: string) {
    setFlow({ step: "verification", email, password });
  }

  // Код подтверждён (200): вход завершён тем же путём, что и при входе.
  function handleVerified(user: User) {
    void finish(user);
  }

  // Возврат к форме: email и пароль остаются в state для initialValues.
  function handleBack() {
    setFlow((state) => ({ ...state, step: "form" }));
  }

  const initialValues: AuthFormInitialValues = {
    email: flow.email,
    password: flow.password,
  };

  return {
    step: flow.step,
    email: flow.email,
    password: flow.password,
    initialValues,
    handleAccepted,
    handleAuthenticated,
    handleEmailNotVerified,
    handleVerified,
    handleBack,
  };
}
