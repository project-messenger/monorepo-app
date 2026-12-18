"use client";

import { useLayoutEffect, useState } from "react";

import type { User } from "@/shared/api";

import { useAuthSuccess } from "./use-auth-success";
import { useEmailVerification } from "./use-email-verification";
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
 * Адрес возврата после входа (returnTo) приходит со страницы входа.
 */
export function useAuthFlow(options?: { returnTo?: string | null }) {
  const { finish } = useAuthSuccess();
  const [flow, setFlow] = useState<AuthFlowState>(initialFlowState);
  // Каждый новый вход на экран подтверждения (регистрация или 403) увеличивает
  // счётчик: по нему хак проверки сбрасывает старое состояние и отбрасывает
  // ответы запросов прошлой попытки.
  const [attempt, setAttempt] = useState(0);

  // При скрытии страницы (Activity, cacheComponents) шаг/почта/пароль и состояние
  // попытки верификации сбрасываются, чтобы возврат (в т.ч. Back) показывал чистую
  // форму; attempt+1 — существующий механизм сброса состояния верификации и отброса
  // ответов прошлой попытки (см. комментарий у attempt).
  useLayoutEffect(
    () => () => {
      setFlow(initialFlowState);
      setAttempt((value) => value + 1);
    },
    [],
  );

  // Регистрация принята (202): письмо отправлено, показываем ввод кода.
  function handleAccepted(email: string, password: string) {
    setAttempt((value) => value + 1);
    setFlow({ step: "verification", email, password });
  }

  // Успешная аутентификация одна для входа (200) и подтверждения кода (200):
  // одна функция на оба места — onAuthenticated и onVerified.
  function handleAuthenticated(user: User) {
    void finish(user, options);
  }

  // 401 invalid_credentials: мутация уже отклонена, поэтому возвращаемся к
  // форме напрямую, в обход guard'а handleBack.
  function handleInvalidCredentials() {
    setFlow((state) => ({ ...state, step: "form" }));
  }

  const verification = useEmailVerification({
    email: flow.email,
    password: flow.password,
    onVerified: handleAuthenticated,
    onInvalidCredentials: handleInvalidCredentials,
    attempt,
  });

  // 403 email_not_verified: тот же экран ввода кода, что и после регистрации.
  function handleEmailNotVerified(email: string, password: string) {
    setAttempt((value) => value + 1);
    setFlow({ step: "verification", email, password });
  }

  // Возврат к форме: email и пароль остаются в state для initialValues.
  // Во время отправки кода или повторной отправки возврат заблокирован.
  function handleBack() {
    if (verification.isVerifying || verification.isResending) return;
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
    verification,
    isVerifying: verification.isVerifying,
    handleAccepted,
    handleAuthenticated,
    handleEmailNotVerified,
    // Экран подтверждения завершает вход тем же путём, что и сам вход.
    handleVerified: handleAuthenticated,
    handleBack,
  };
}
