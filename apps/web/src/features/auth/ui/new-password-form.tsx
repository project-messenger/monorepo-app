import { ArrowRight, LoaderCircle } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { FieldGroup } from "@/shared/ui/field";

import { useNewPasswordForm } from "../model/use-new-password-form";
import { PasswordField } from "./password-field";

export function NewPasswordForm({ token }: { token: string }) {
  const { passwordField, passwordError, isPending, onFormSubmit } =
    useNewPasswordForm(token);

  return (
    <form noValidate onSubmit={onFormSubmit}>
      <FieldGroup>
        <PasswordField
          id="reset-password"
          label="Новый пароль"
          autoComplete="new-password"
          placeholder="Введите новый пароль"
          disabled={isPending}
          error={passwordError}
          {...passwordField}
        />

        <Button
          type="submit"
          size="auth"
          className="w-full justify-between"
          disabled={isPending}
        >
          {isPending ? "Сохраняем…" : "Сохранить пароль"}
          {isPending ? (
            <LoaderCircle
              data-icon="inline-end"
              className="animate-spin"
              aria-hidden="true"
            />
          ) : (
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          )}
        </Button>
      </FieldGroup>
    </form>
  );
}
