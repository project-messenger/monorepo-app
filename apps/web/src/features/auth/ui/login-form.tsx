"use client";

import NextLink from "next/link";

import {
  FieldDescription,
  FieldGroup,
  FieldSeparator,
} from "@/shared/ui/field";

import type { LoginData } from "../model/schemas";
import { AuthForm } from "./auth-form";
import { AuthHeader } from "./auth-header";
import { OAuthButtons } from "./oauth-buttons";

function LoginForm() {
  // TODO: подключить бэкенд авторизации
  function onSubmit(data: LoginData) {
    void data;
  }

  return (
    <>
      <FieldDescription className="mb-6 text-center">
        Нет аккаунта? <NextLink href="/register">Зарегистрироваться</NextLink>
      </FieldDescription>

      <AuthHeader
        title="С возвращением"
        description="Войдите, чтобы продолжить работу с командой."
      />

      <FieldGroup>
        <AuthForm mode="login" onSubmit={onSubmit} />

        <FieldSeparator>или</FieldSeparator>

        <OAuthButtons intent="login" />
      </FieldGroup>
    </>
  );
}

export { LoginForm };
