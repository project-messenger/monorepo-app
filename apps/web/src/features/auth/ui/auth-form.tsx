"use client";

import { Controller, useForm } from "react-hook-form";
import {
  type LoginData,
  type LoginFormValues,
  type RegisterData,
  type RegisterFormValues,
  createAuthResolver,
} from "../model/schemas";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/shared/ui/field";
import { Link } from "@/shared/ui/link";
import { PasswordInput } from "@/shared/ui/password-input";
import { Checkbox } from "@/shared/ui/checkbox";
import { Button } from "@/shared/ui/button";
import { registerRequestPasswordMin } from "@/shared/api/generated/model";
import { TextField } from "./text-field";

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
  const {
    register,
    control,
    handleSubmit,
    getFieldState,
    formState: { errors },
  } = useForm<AuthFormValues, unknown, AuthFormData>({
    resolver: createAuthResolver(props.mode),
    defaultValues: isRegister
      ? {
          name: "",
          email: "",
          password: "",
          confirm: "",
          terms: false,
        }
      : {
          email: "",
          password: "",
        },
  });

  const invalid = (name: keyof LoginFormValues | keyof RegisterFormValues) =>
    name in errors || undefined;

  const passwordError = getFieldState("password").error;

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
            error={getFieldState("name").error}
            {...register("name")}
          />
        )}
        <TextField
          id="email"
          label="Рабочая почта"
          type="email"
          autoComplete="email"
          placeholder="you@company.ru"
          error={getFieldState("email").error}
          {...register("email")}
        />
        <Field data-invalid={invalid("password")}>
          <div className="flex items-center justify-between">
            <FieldLabel htmlFor="password">Пароль</FieldLabel>
            {!isRegister && (
              <Link href="#" variant="inline">
                Забыли пароль?
              </Link>
            )}
          </div>

          <PasswordInput
            id="password"
            autoComplete={isRegister ? "new-password" : "current-password"}
            aria-invalid={invalid("password")}
            aria-describedby={passwordError ? "password-error" : undefined}
            {...register("password")}
          />

          {passwordError ? (
            <FieldError id="password-error" errors={[passwordError]} />
          ) : isRegister ? (
            <FieldDescription>
              Минимум {registerRequestPasswordMin} символов
            </FieldDescription>
          ) : null}
        </Field>
        {isRegister && (
          <Field data-invalid={invalid("confirm")}>
            <FieldLabel htmlFor="confirm">Повторите пароль</FieldLabel>
            <PasswordInput
              id="confirm"
              autoComplete="new-password"
              aria-invalid={invalid("confirm")}
              aria-describedby={
                invalid("confirm") ? "confirm-error" : undefined
              }
              {...register("confirm")}
            />
            <FieldError
              id="confirm-error"
              errors={[getFieldState("confirm").error]}
            />
          </Field>
        )}
        {isRegister && (
          <>
            <Controller
              control={control}
              name="terms"
              render={({ field: { value, onChange, ...field } }) => (
                <Field orientation="horizontal" data-invalid={invalid("terms")}>
                  <Checkbox
                    id="terms"
                    checked={value}
                    onCheckedChange={onChange}
                    aria-invalid={invalid("terms")}
                    aria-describedby={
                      invalid("terms") ? "terms-error" : undefined
                    }
                    {...field}
                  />
                  <FieldLabel htmlFor="terms">
                    Принимаю условия использования и политику конфиденциальности
                  </FieldLabel>
                </Field>
              )}
            />
            <FieldError
              id="terms-error"
              className="-mt-3"
              errors={[getFieldState("terms").error]}
            />
          </>
        )}
        <Field>
          <Button type="submit">
            {isRegister ? "Создать аккаунт" : "Войти"}
          </Button>
        </Field>
      </FieldGroup>
    </form>
  );
}

export { AuthForm };
