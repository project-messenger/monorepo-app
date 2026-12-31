"use client";

import { Link } from "@/shared/ui/link";

import { FieldGroup, FieldSeparator } from "@/shared/ui/field";

import type { AuthFormInitialValues } from "../../model/forms/types";
import { useRegister } from "../../model/forms/use-register";
import { AuthForm } from "../forms/auth-form";
import { AuthHeader } from "../forms/auth-header";
import { OAuthButtons } from "../oauth/oauth-buttons";
import { Typography } from "@/shared/ui/typography";

type RegisterFormProps = {
  /** Значения для восстановления при возврате с экрана подтверждения. */
  initialValues?: AuthFormInitialValues;
  /** 202 от бэкенда: письмо отправлено, переходим к вводу кода. */
  onAccepted: (email: string, password: string) => void;
};

export function RegisterForm({ initialValues, onAccepted }: RegisterFormProps) {
  const { submit, clearError, error, fieldErrors, isPending } = useRegister({
    onAccepted,
  });

  return (
    <>
      <Typography
        variant="body"
        className="text-right text-primary not-last:mb-6 lg:not-last:mb-14"
      >
        Уже есть аккаунт?{" "}
        <Link
          href="/login"
          className="text-primary underline-offset-4 hover:text-primary hover:underline"
        >
          Войти
        </Link>
      </Typography>

      <AuthHeader
        title={"Начните работать в\u00A0одном ритме"}
        description="Создайте аккаунт — команда уже ближе."
      />

      <FieldGroup>
        <AuthForm
          mode="register"
          onSubmit={submit}
          onFieldChange={clearError}
          statusError={error}
          fieldErrors={fieldErrors}
          isPending={isPending}
          initialValues={initialValues}
        />

        <FieldSeparator>или</FieldSeparator>

        <OAuthButtons intent="register" />
      </FieldGroup>
    </>
  );
}
