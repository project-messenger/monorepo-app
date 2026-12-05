"use client";

import { useForm } from "react-hook-form";
import {
  type LoginData,
  type LoginFormValues,
  type RegisterData,
  type RegisterFormValues,
  createAuthResolver,
} from "../model/schemas";
import { Field, FieldGroup } from "@/shared/ui/field";
import { Link } from "@/shared/ui/link";
import { Button } from "@/shared/ui/button";
import { registerRequestPasswordMin } from "@/shared/api/generated/model";
import { TextField } from "./text-field";
import { getDefaultValues } from "../lib/get-default-values";
import { PasswordField } from "./password-field";
import { Typography } from "@/shared/ui/typography";

type AuthFormProps =
  | {
      mode: "login";
      onSubmit: (data: LoginData) => void;
    }
  | {
      mode: "register";
      onSubmit: (data: RegisterData) => void;
    };

type AuthFormValues = LoginFormValues | RegisterFormValues;
type AuthFormData = LoginData | RegisterData;

function AuthForm(props: AuthFormProps) {
  const isRegister = props.mode === "register";
  const { register, handleSubmit, getFieldState, formState } = useForm<
    AuthFormValues,
    unknown,
    AuthFormData
  >({
    resolver: createAuthResolver(props.mode),
    defaultValues: getDefaultValues(props.mode),
  });

  function submit(data: AuthFormData) {
    if (props.mode === "login") {
      props.onSubmit(data);
    } else if ("name" in data) {
      props.onSubmit(data);
    }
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
              <Link href="#" variant="inline">
                Забыли пароль?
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
        <Field>
          <Button type="submit">
            {isRegister ? "Создать аккаунт" : "Войти"}
          </Button>
        </Field>
        {isRegister && (
          <Typography variant="caption" className="text-muted-foreground">
            Продолжая, вы принимаете условия использования и политику
            конфиденциальности.
          </Typography>
        )}
      </FieldGroup>
    </form>
  );
}

export { AuthForm };
