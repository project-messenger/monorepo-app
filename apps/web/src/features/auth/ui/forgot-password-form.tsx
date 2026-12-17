"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import { useForgotPassword } from "../model/use-forgot-password";
import { AuthHeader } from "./auth-header";

export function ForgotPasswordForm() {
  const {
    email,
    requestAccepted,
    canRequest,
    timeLabel,
    handleSubmit,
    handleEmailChange,
  } = useForgotPassword();

  return (
    <div className="mt-10 flex flex-col">
      <Typography
        variant="caption"
        className="mb-2 tracking-wide text-primary uppercase"
      >
        Восстановление доступа
      </Typography>

      <AuthHeader
        title="Восстановление пароля"
        description={
          requestAccepted
            ? "Если аккаунт с таким email зарегистрирован, мы отправили на него ссылку для сброса пароля."
            : "Введите email, указанный при регистрации. Мы отправим ссылку для сброса пароля."
        }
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
              required
              value={email}
              placeholder="name@example.com"
              onChange={(event) => handleEmailChange(event.currentTarget.value)}
            />
          </Field>

          {canRequest ? (
            <Button
              type="submit"
              size="auth"
              className="w-full justify-between"
            >
              Отправить ссылку
              <ArrowRight data-icon="inline-end" aria-hidden="true" />
            </Button>
          ) : (
            <Typography variant="body-small" className="text-muted-foreground">
              Отправить ещё раз через {timeLabel}
            </Typography>
          )}
        </FieldGroup>
      </form>

      <Link
        href="/login"
        className="mt-10 inline-flex w-fit items-center gap-2 text-primary hover:text-primary hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        <Typography as="span" variant="body-small">
          Вернуться ко входу
        </Typography>
      </Link>
    </div>
  );
}
