import { ArrowLeft } from "lucide-react";

import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import { AuthHeader } from "./auth-header";
import { InvalidResetLinkContent } from "./invalid-reset-link-content";
import { NewPasswordForm } from "./new-password-form";

type PasswordResetScreenProps =
  { state: "invalid-link" } | { state: "new-password"; token: string };

export function PasswordResetScreen(props: PasswordResetScreenProps) {
  const { state } = props;
  const title =
    state === "invalid-link" ? "Ссылка недействительна" : "Новый пароль";

  return (
    <div className="mt-10 flex flex-col">
      <Typography
        variant="caption"
        className="mb-2 tracking-wide text-primary uppercase"
      >
        Восстановление доступа
      </Typography>

      <AuthHeader title={title} />

      {state === "invalid-link" ? (
        <InvalidResetLinkContent />
      ) : (
        <NewPasswordForm token={props.token} />
      )}

      <Link
        href="/login"
        className="mt-10 inline-flex w-fit items-center gap-2 text-primary hover:text-primary hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        <Typography as="span" variant="body-small">
          Вернуться ко входу
        </Typography>
      </Link>
    </div>
  );
}
