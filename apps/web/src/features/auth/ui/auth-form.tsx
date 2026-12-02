"use client";

import { Controller, useForm } from "react-hook-form";
import {
  type LoginData,
  type LoginFormValues,
  type RegisterData,
  type RegisterFormValues,
  loginSchema,
  registerSchema,
} from "../model/schemas";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Link } from "@/shared/ui/link";
import { PasswordInput } from "@/shared/ui/password-input";
import { Checkbox } from "@/shared/ui/checkbox";
import { Button } from "@/shared/ui/button";
import { authErrorMessage } from "../model/error-messages";
import { registerRequestPasswordMin } from "@/shared/api/generated/model";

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
  const schema = isRegister ? registerSchema : loginSchema;
  const {
    register,
    control,
    handleSubmit,
    getFieldState,
    formState: { errors },
  } = useForm<AuthFormValues, unknown, AuthFormData>({
    resolver: zodResolver(schema, {
      error: authErrorMessage,
    }),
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
          remember: true,
        },
  });

  const invalid = (name: keyof LoginFormValues | keyof RegisterFormValues) =>
    name in errors || undefined;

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
          <Field data-invalid={invalid("name")}>
            <FieldLabel htmlFor="name">Имя</FieldLabel>
            <Input
              id="name"
              autoComplete="name"
              placeholder="Иван Иванов"
              aria-invalid={invalid("name")}
              {...register("name")}
            />
            <FieldError errors={[getFieldState("name").error]} />
          </Field>
        )}

        <Field data-invalid={invalid("email")}>
          <FieldLabel htmlFor="email">Рабочая почта</FieldLabel>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.ru"
            aria-invalid={invalid("email")}
            {...register("email")}
          />
          <FieldError errors={[errors.email]} />
        </Field>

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
            {...register("password")}
          />

          {errors.password ? (
            <FieldError errors={[errors.password]} />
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
              {...register("confirm")}
            />
            <FieldError errors={[getFieldState("confirm").error]} />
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
                    {...field}
                  />
                  <FieldLabel htmlFor="terms" className="font-normal">
                    Принимаю условия использования и политику конфиденциальности
                  </FieldLabel>
                </Field>
              )}
            />
            <FieldError
              className="-mt-3"
              errors={[getFieldState("terms").error]}
            />
          </>
        )}

        {!isRegister && (
          <Controller
            control={control}
            name="remember"
            render={({ field: { value, onChange, ...field } }) => (
              <Field orientation="horizontal">
                <Checkbox
                  id="remember"
                  checked={value}
                  onCheckedChange={onChange}
                  {...field}
                />
                <FieldLabel htmlFor="remember" className="font-normal">
                  Запомнить меня
                </FieldLabel>
              </Field>
            )}
          />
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
