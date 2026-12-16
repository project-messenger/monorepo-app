"use client";

import type { FormEvent } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import { AuthHeader } from "./auth-header";

export function ForgotPasswordForm() {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
  }

  return (
    <div className="flex flex-col">
      <Link
        href="/login"
        className="mb-10 inline-flex w-fit items-center gap-2 text-primary hover:text-primary hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        <Typography as="span" variant="body-small">
          Вернуться ко входу
        </Typography>
      </Link>

      <Typography
        variant="caption"
        className="mb-2 tracking-wide text-primary uppercase"
      >
        Восстановление доступа
      </Typography>

      <AuthHeader
        title="Восстановление пароля"
        description="Введите email, указанный при регистрации. Мы отправим ссылку для сброса пароля."
      />

      <form onSubmit={handleSubmit}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="forgot-password-email">Email</FieldLabel>
            <Input
              id="forgot-password-email"
              type="email"
              variant="auth"
              autoComplete="email"
              placeholder="name@example.com"
            />
          </Field>

          <Button type="submit" size="auth" className="w-full justify-between">
            Отправить ссылку
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </FieldGroup>
      </form>
    </div>
  );
}
