"use client";

import { FieldGroup, FieldSeparator } from "@/shared/ui/field";

import type { LoginData } from "../model/schemas";
import { AuthForm } from "./auth-form";
import { AuthHeader } from "./auth-header";
import { OAuthButtons } from "./oauth-buttons";
import { Typography } from "@/shared/ui/typography";
import { Link } from "@/shared/ui/link";
import { ArrowRight } from "lucide-react";

function LoginForm() {
  // TODO: подключить бэкенд авторизации
  function onSubmit(data: LoginData) {
    void data;
  }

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
        <AuthForm mode="login" onSubmit={onSubmit} />
        <FieldSeparator>или</FieldSeparator>
        <OAuthButtons intent="login" />
        <div className="flex min-h-24 flex-col gap-2.25 rounded-lg bg-surface-linked px-4 py-3.5">
          <Typography as="h2" variant="label-button">
            Не получается войти?
          </Typography>

          <Typography variant="body-small">
            <Link
              href="#"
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

export { LoginForm };
