"use client";

import Link from "next/link";

import {
  FieldDescription,
  FieldGroup,
  FieldSeparator,
} from "@/shared/ui/field";

import type { RegisterData } from "../model/schemas";
import { AuthForm } from "./auth-form";
import { AuthHeader } from "./auth-header";
import { OAuthButtons } from "./oauth-buttons";

function RegisterForm() {
  // TODO: подключить бэкенд регистрации
  function onSubmit(data: RegisterData) {
    void data;
  }
  return (
    <>
      <FieldDescription className="mb-6 text-center">
        Уже есть аккаунт? <Link href="/login">Войти</Link>
      </FieldDescription>

      <AuthHeader
        title="Начните работать в одном ритме"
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
