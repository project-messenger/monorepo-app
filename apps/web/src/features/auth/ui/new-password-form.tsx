import { ArrowRight } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { FieldGroup } from "@/shared/ui/field";

import { useNewPasswordForm } from "../model/use-new-password-form";
import { PasswordField } from "./password-field";

export function NewPasswordForm() {
  const { passwordField, passwordError, handleSubmit } = useNewPasswordForm();

  return (
    <form noValidate onSubmit={handleSubmit}>
      <FieldGroup>
        <PasswordField
          id="reset-password"
          label="Новый пароль"
          autoComplete="new-password"
          placeholder="Введите новый пароль"
          error={passwordError}
          {...passwordField}
        />

        <Button type="submit" size="auth" className="w-full justify-between">
          Сохранить пароль
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Button>
      </FieldGroup>
    </form>
  );
}
