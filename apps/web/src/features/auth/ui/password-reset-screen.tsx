import { ArrowLeft } from "lucide-react";

import { ROUTES } from "@/shared/config";
import { Link } from "@/shared/ui/link";
import { Typography } from "@/shared/ui/typography";

import { passwordResetCopy } from "../config/password-reset";
import { AuthHeader } from "./auth-header";
import { InvalidResetLinkContent } from "./invalid-reset-link-content";
import { NewPasswordForm } from "./new-password-form";

type PasswordResetScreenProps =
  { state: "invalid-link" } | { state: "new-password"; token: string };

export function PasswordResetScreen(props: PasswordResetScreenProps) {
  const { state } = props;
  const title =
    state === "invalid-link"
      ? passwordResetCopy.invalidLink.title
      : passwordResetCopy.reset.title;

  return (
    <div className="mt-10 flex flex-col">
      <Typography
        variant="caption"
        className="mb-2 tracking-wide text-primary uppercase"
      >
        {passwordResetCopy.eyebrow}
      </Typography>

      <AuthHeader title={title} />

      {state === "invalid-link" ? (
        <InvalidResetLinkContent />
      ) : (
        <NewPasswordForm token={props.token} />
      )}

      <Link
        href={ROUTES.LOGIN}
        className="mt-10 inline-flex w-fit items-center gap-2 text-primary hover:text-primary hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        <Typography as="span" variant="body-small">
          {passwordResetCopy.returnToLogin}
        </Typography>
      </Link>
    </div>
  );
}
