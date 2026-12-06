"use client";

import { ArrowRight } from "lucide-react";

import { registerRequestPasswordMin } from "@/shared/api/generated/model";
import { Button } from "@/shared/ui/button";
import { Field, FieldGroup } from "@/shared/ui/field";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import type { AuthFormProps } from "../model/types";
import { useAuthForm } from "../model/use-auth-form";
import { PasswordField } from "./password-field";
import { TextField } from "./text-field";

function AuthForm(props: AuthFormProps) {
  const {
    isRegister,
    register,
    handleSubmit,
    getFieldState,
    formState,
    submit,
  } = useAuthForm(props);

  return (
    <form noValidate onSubmit={handleSubmit(submit)}>
      <FieldGroup>
        {isRegister && (
          <TextField
            id="name"
            label="Имя"
            autoComplete="name"
            placeholder="Иван Иванов"
            error={getFieldState("name", formState).error}
            {...register("name")}
          />
        )}
        <TextField
          id="email"
          label="Рабочая почта"
          type="email"
          autoComplete="email"
          placeholder="you@company.ru"
          error={getFieldState("email", formState).error}
          {...register("email")}
        />
        <PasswordField
          id="password"
          label="Пароль"
          autoComplete={isRegister ? "new-password" : "current-password"}
          error={getFieldState("password", formState).error}
          labelAction={
            !isRegister && (
              <Link
                href="#"
                className="text-primary underline-offset-4 hover:text-primary hover:underline"
              >
                <Typography as="span" variant="body-small">
                  Забыли пароль?
                </Typography>
              </Link>
            )
          }
          description={
            isRegister && `Минимум ${registerRequestPasswordMin} символов`
          }
          {...register("password")}
        />
        {isRegister && (
          <PasswordField
            id="confirm"
            label="Повторите пароль"
            autoComplete="new-password"
            error={getFieldState("confirm", formState).error}
            {...register("confirm")}
          />
        )}
        {isRegister && (
          <Typography variant="caption" className="text-muted-foreground">
            Продолжая, вы принимаете условия использования и политику
            конфиденциальности.
          </Typography>
        )}
        <Field>
          <Button type="submit" size="auth" className="justify-start">
            {isRegister ? "Создать аккаунт" : "Войти"}
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </Field>
      </FieldGroup>
    </form>
  );
}

export { AuthForm };
