"use client";

import { Link } from "@/shared/ui/link";

import { FieldGroup, FieldSeparator } from "@/shared/ui/field";

import type { RegisterData } from "../model/schemas";
import { AuthForm } from "./auth-form";
import { AuthHeader } from "./auth-header";
import { OAuthButtons } from "./oauth-buttons";
import { Typography } from "@/shared/ui/typography";

function RegisterForm() {
  // TODO: подключить бэкенд регистрации
  function onSubmit(data: RegisterData) {
    void data;
  }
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
        <AuthForm mode="register" onSubmit={onSubmit} />

        <FieldSeparator>или</FieldSeparator>

        <OAuthButtons intent="register" />
      </FieldGroup>
    </>
  );
}

export { RegisterForm };
