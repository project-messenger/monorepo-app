import { ArrowRight } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { FieldGroup } from "@/shared/ui/field";

import { PasswordField } from "./password-field";

export function NewPasswordForm() {
  return (
    <FieldGroup>
      <PasswordField
        id="reset-password"
        label="Новый пароль"
        autoComplete="new-password"
        placeholder="Введите новый пароль"
      />

      <Button type="button" size="auth" className="w-full justify-between">
        Сохранить пароль
        <ArrowRight data-icon="inline-end" aria-hidden="true" />
      </Button>
    </FieldGroup>
  );
}
