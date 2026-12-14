"use client";

import { ArrowRight, X } from "lucide-react";
import { useForm } from "react-hook-form";

import type { RegisterByInvitationRequest } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { PasswordInput } from "@/shared/ui/password-input";
import { Spinner } from "@/shared/ui/spinner";
import { Typography } from "@/shared/ui/typography";

import {
  inviteRegisterResolver,
  type InviteRegisterFormValues,
} from "../model/invite-schema";

type InviteRegisterFormProps = {
  email: string;
  workspaceName: string;
  isRegistering: boolean;
  registerError: string | null;
  onSubmit: (data: RegisterByInvitationRequest) => void;
  onClearRegisterError: () => void;
};

function InviteRegisterForm(props: InviteRegisterFormProps) {
  const {
    email,
    workspaceName,
    isRegistering,
    registerError,
    onSubmit,
    onClearRegisterError,
  } = props;

  // Третий дженерик — тип результата transform схемы: handleSubmit отдаёт
  // RegisterByInvitationRequest без confirm (тот же приём, что в use-auth-form).
  const { register, handleSubmit, getFieldState, formState } = useForm<
    InviteRegisterFormValues,
    unknown,
    RegisterByInvitationRequest
  >({
    resolver: inviteRegisterResolver,
    mode: "onTouched",
  });

  const nameRegistration = register("name");
  const passwordRegistration = register("password");
  const confirmRegistration = register("confirm");

  const nameError = getFieldState("name", formState).error;
  const passwordError = getFieldState("password", formState).error;
  const confirmError = getFieldState("confirm", formState).error;

  // undefined, а не false: у валидного поля data-invalid и aria-invalid
  // не должны появляться (тот же приём, что в TextField из features/auth).
  const nameInvalid = nameError != null || undefined;
  const passwordInvalid = passwordError != null || undefined;
  const confirmInvalid = confirmError != null || undefined;

  const isPending = formState.isSubmitting || isRegistering;
  const showSubmitIcon = !isPending;

  const workspaceText = `Создастся аккаунт, и вас сразу добавят в пространство «${workspaceName}».`;
  const emailText = `Вы регистрируете аккаунт для «${email}» — почта уже подтверждена по ссылке, код из письма не нужен.`;

  // Правка любого поля сбрасывает устаревшую серверную ошибку регистрации.
  function handleInput() {
    if (registerError !== null) onClearRegisterError();
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit((data) => onSubmit(data))}
      onInput={handleInput}
    >
      <FieldGroup>
        {registerError !== null && (
          <div role="alert" className="flex items-start justify-between gap-2">
            <Typography variant="body-small" className="text-destructive">
              {registerError}
            </Typography>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Закрыть сообщение об ошибке"
              onClick={onClearRegisterError}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Typography variant="body-small">{emailText}</Typography>
          <Typography variant="body-small">{workspaceText}</Typography>
        </div>
        <Field data-invalid={nameInvalid}>
          <FieldLabel
            htmlFor="invite-name"
            className="text-muted-foreground group-data-[invalid=true]/field:text-destructive"
          >
            Имя
          </FieldLabel>
          <Input
            id="invite-name"
            variant="auth"
            placeholder="Введите имя"
            autoComplete="name"
            {...nameRegistration}
            aria-invalid={nameInvalid}
            aria-describedby={nameError ? "invite-name-error" : undefined}
            disabled={isPending}
          />
          {/* Зарезервированная строка под ошибкой: появление ошибки не сдвигает верстку. */}
          <div className="min-h-[1.178rem]">
            <FieldError id="invite-name-error" errors={[nameError]} />
          </div>
        </Field>
        <Field data-invalid={passwordInvalid}>
          <FieldLabel
            htmlFor="invite-password"
            className="text-muted-foreground group-data-[invalid=true]/field:text-destructive"
          >
            Пароль
          </FieldLabel>
          <PasswordInput
            id="invite-password"
            variant="auth"
            placeholder="Введите пароль"
            autoComplete="new-password"
            {...passwordRegistration}
            aria-invalid={passwordInvalid}
            aria-describedby={
              passwordError ? "invite-password-error" : undefined
            }
            disabled={isPending}
          />
          <div className="min-h-[1.178rem]">
            <FieldError id="invite-password-error" errors={[passwordError]} />
          </div>
        </Field>
        <Field data-invalid={confirmInvalid}>
          <FieldLabel
            htmlFor="invite-confirm"
            className="text-muted-foreground group-data-[invalid=true]/field:text-destructive"
          >
            Подтверждение пароля
          </FieldLabel>
          <PasswordInput
            id="invite-confirm"
            variant="auth"
            placeholder="Повторите пароль"
            autoComplete="new-password"
            {...confirmRegistration}
            aria-invalid={confirmInvalid}
            aria-describedby={confirmError ? "invite-confirm-error" : undefined}
            disabled={isPending}
          />
          <div className="min-h-[1.178rem]">
            <FieldError id="invite-confirm-error" errors={[confirmError]} />
          </div>
        </Field>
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
            Создать аккаунт и войти
            {showSubmitIcon && (
              <ArrowRight data-icon="inline-end" aria-hidden="true" />
            )}
          </Button>
        </Field>
      </FieldGroup>
    </form>
  );
}

export default InviteRegisterForm;
