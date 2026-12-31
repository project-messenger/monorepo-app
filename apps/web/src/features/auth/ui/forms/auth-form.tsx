"use client";

import type { ChangeEvent } from "react";
import { ArrowRight } from "lucide-react";
import type { UseFormRegisterReturn } from "react-hook-form";

import { registerRequestPasswordMin } from "@/shared/api/generated/model";
import { ROUTES } from "@/shared/config";
import { Button } from "@/shared/ui/button";
import { Field, FieldGroup } from "@/shared/ui/field";
import { Link } from "@/shared/ui/link";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import type {
  AuthFormFieldErrors,
  AuthFormFieldName,
  AuthFormProps,
} from "../../model/forms/types";
import { useAuthForm } from "../../model/forms/use-auth-form";
import { PasswordField } from "./password-field";
import { TextField } from "./text-field";

type AuthFormComponentProps = AuthFormProps & {
  // Сбрасывает устаревшие серверные ошибки (статуса и изменённого поля) при правке поля.
  onFieldChange?: (field: AuthFormFieldName) => void;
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

  const nameRegistration = register("name");
  const emailRegistration = register("email");
  const passwordRegistration = register("password");
  const confirmRegistration = register("confirm");

  // Правка поля сбрасывает устаревшие серверные ошибки; имя поля передаётся,
  // чтобы очистить ошибку конкретного поля.
  function fieldProps(
    registration: UseFormRegisterReturn,
    field: AuthFormFieldName,
  ) {
    return {
      ...registration,
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        void registration.onChange(event);
        onFieldChange?.(field);
      },
    };
  }

  // Серверная ошибка поля важнее zod-ошибки формы: показываем её первой.
  function serverFieldError(field: keyof NonNullable<AuthFormFieldErrors>) {
    const message = fieldErrors?.[field];
    return message ? { type: "server", message } : undefined;
  }

  const showSubmitIcon = !isPending;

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
            {...fieldProps(nameRegistration, "name")}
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
          {...fieldProps(emailRegistration, "email")}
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
                href={ROUTES.FORGOT_PASSWORD}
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
          {...fieldProps(passwordRegistration, "password")}
        />
        {isRegister && (
          <PasswordField
            id="confirm"
            label="Повторите пароль"
            autoComplete="new-password"
            error={getFieldState("confirm", formState).error}
            {...fieldProps(confirmRegistration, "confirm")}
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
            {isPending && (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            )}
            {isRegister ? "Создать аккаунт" : "Войти"}
            {showSubmitIcon && (
              <ArrowRight data-icon="inline-end" aria-hidden="true" />
            )}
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
