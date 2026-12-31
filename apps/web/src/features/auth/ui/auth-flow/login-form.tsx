"use client";

import { type User } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { FieldGroup, FieldSeparator } from "@/shared/ui/field";

import type { AuthFormInitialValues } from "../../model/forms/types";
import { useLogin } from "../../model/forms/use-login";
import { AuthForm } from "../forms/auth-form";
import { AuthHeader } from "../forms/auth-header";
import { OAuthButtons } from "../oauth/oauth-buttons";
import { Typography } from "@/shared/ui/typography";
import { Link } from "@/shared/ui/link";
import { ArrowRight } from "lucide-react";

type LoginFormProps = {
  /** Значения для восстановления при возврате с экрана подтверждения. */
  initialValues?: AuthFormInitialValues;
  /** Успешный вход: пользователь и cookie сессии уже получены. */
  onAuthenticated: (user: User) => void;
  /** 403 email_not_verified: показываем шаг ввода кода. */
  onEmailNotVerified: (email: string, password: string) => void;
};

export function LoginForm({
  initialValues,
  onAuthenticated,
  onEmailNotVerified,
}: LoginFormProps) {
  const { submit, clearError, error, fieldErrors, isPending } = useLogin({
    onAuthenticated,
    onEmailNotVerified,
  });

  return (
    <>
      <Typography
        variant="body"
        className="text-right text-primary not-last:mb-6 lg:not-last:mb-14"
      >
        Нет аккаунта?{" "}
        <Link
          href="/register"
          className="text-primary underline-offset-4 hover:text-primary hover:underline"
        >
          Зарегистрироваться
        </Link>
      </Typography>

      <AuthHeader
        title="С возвращением"
        description="Войдите, чтобы продолжить работу с командой."
      />

      <FieldGroup>
        <AuthForm
          mode="login"
          onSubmit={submit}
          onFieldChange={clearError}
          statusError={error}
          fieldErrors={fieldErrors}
          isPending={isPending}
          initialValues={initialValues}
        />
        <FieldSeparator>или</FieldSeparator>
        <OAuthButtons intent="login" />
        <div className="flex min-h-24 flex-col gap-2.25 rounded-lg bg-surface-linked px-4 py-3.5">
          <Typography as="h2" variant="label-button">
            Не получается войти?
          </Typography>

          <Typography variant="body-small">
            <Link
              href={ROUTES.FORGOT_PASSWORD}
              className="text-primary hover:text-primary hover:underline"
            >
              Отправить ссылку для сброса пароля
              <span className="block">
                на рабочую почту{" "}
                <ArrowRight
                  className="inline-block size-3.5 align-middle"
                  aria-hidden="true"
                />
              </span>
            </Link>
          </Typography>
        </div>
      </FieldGroup>
    </>
  );
}
