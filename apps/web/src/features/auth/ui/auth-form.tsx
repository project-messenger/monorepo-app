"use client";

import { ArrowRight } from "lucide-react";

import { registerRequestPasswordMin } from "@/shared/api/generated/model";
import { Button } from "@/shared/ui/button";
import { Field, FieldGroup } from "@/shared/ui/field";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import type { AuthFormFieldErrors, AuthFormProps } from "../model/types";
import { useAuthForm } from "../model/use-auth-form";
import { PasswordField } from "./password-field";
import { TextField } from "./text-field";

type AuthFormComponentProps = AuthFormProps & {
  // Сбрасывает устаревшую ошибку статуса при правке email или пароля.
  onFieldChange?: () => void;
};

function AuthForm(props: AuthFormComponentProps) {
  const { fieldErrors, statusError, isPending, onFieldChange } = props;
  const {
    isRegister,
    register,
    handleSubmit,
    getFieldState,
    formState,
    submit,
  } = useAuthForm(props);

  const emailRegistration = register("email");
  const passwordRegistration = register("password");

  // Серверная ошибка поля важнее zod-ошибки формы: показываем её первой.
  function serverFieldError(field: keyof NonNullable<AuthFormFieldErrors>) {
    const message = fieldErrors?.[field];
    return message ? { type: "server", message } : undefined;
  }

  return (
    <form noValidate onSubmit={handleSubmit(submit)}>
      <FieldGroup>
        {isRegister && (
          <TextField
            id="name"
            label="Имя"
            autoComplete="name"
            placeholder="Иван Иванов"
            error={
              serverFieldError("name") ?? getFieldState("name", formState).error
            }
            {...register("name")}
          />
        )}
        <TextField
          id="email"
          label="Рабочая почта"
          type="email"
          autoComplete="email"
          placeholder="you@company.ru"
          error={
            serverFieldError("email") ?? getFieldState("email", formState).error
          }
          {...emailRegistration}
          onChange={(event) => {
            void emailRegistration.onChange(event);
            onFieldChange?.();
          }}
        />
        <PasswordField
          id="password"
          label="Пароль"
          autoComplete={isRegister ? "new-password" : "current-password"}
          error={
            serverFieldError("password") ??
            getFieldState("password", formState).error
          }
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
          {...passwordRegistration}
          onChange={(event) => {
            void passwordRegistration.onChange(event);
            onFieldChange?.();
          }}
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
          <Button
            type="submit"
            size="auth"
            className="justify-start"
            disabled={isPending}
          >
            {isRegister ? "Создать аккаунт" : "Войти"}
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Button>
          {statusError && (
            <Typography
              variant="body-small"
              className="text-destructive"
              role="alert"
            >
              {statusError}
            </Typography>
          )}
        </Field>
      </FieldGroup>
    </form>
  );
}

export { AuthForm };
